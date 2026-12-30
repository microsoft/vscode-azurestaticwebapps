/*---------------------------------------------------------------------------------------------
*  Copyright (c) Microsoft Corporation. All rights reserved.
*  Licensed under the MIT License. See License.txt in the project root for license information.
*--------------------------------------------------------------------------------------------*/

import { AzExtFsExtra, callWithTelemetryAndErrorHandling, IActionContext } from "@microsoft/vscode-azext-utils";
import * as path from 'path';
import { ShellQuotedString, Task, TaskProvider, workspace, WorkspaceFolder } from "vscode";
import { buildPresets } from "../buildPresets/buildPresets";
import { tryGetApiLocations } from "../commands/createStaticWebApp/tryGetApiLocations";
import { funcAddress, swaCliConfigFileName } from "../constants";
import { detectAppFoldersInWorkspace } from '../utils/detectorUtils';
import { localize } from '../utils/localize';
import { SwaShellExecution, SwaTask } from "../vsCodeConfig/tasks";
import { getFolderContainingDbConfigFile } from "./dab";
import { areSupportedPaths, isSupportedConfigName, logSkipped, quoteArg } from "./swaTaskArgs";
import { SWACLIOptions, tryGetStaticWebAppsCliConfig } from "./tryGetStaticWebAppsCliConfig";

export class SwaTaskProvider implements TaskProvider {

    public async resolveTask(): Promise<Task | undefined> {
        return undefined;
    }

    public async provideTasks(): Promise<Task[]> {
        return await callWithTelemetryAndErrorHandling<Task[]>('staticWebApps.provideTasks', async (context: IActionContext): Promise<Task[]> => {
            const tasks: Task[] = [];
            for await (const workspaceFolder of workspace.workspaceFolders ?? []) {
                const workspaceTasks = await this.provideTasksForWorkspaceFolder(workspaceFolder);
                tasks.push(...workspaceTasks);
            }
            context.telemetry.measurements.workspaceFolderCount = workspace.workspaceFolders?.length ?? 0;
            context.telemetry.measurements.detectedCount = tasks.length;
            return tasks;
        }) ?? [];
    }

    async provideTasksForWorkspaceFolder(workspaceFolder: WorkspaceFolder): Promise<Task[]> {
        return await callWithTelemetryAndErrorHandling<Task[]>('staticWebApps.provideTasksForWorkspaceFolder', async (context: IActionContext): Promise<Task[]> => {
            const tasks: Task[] = [];
            if (await AzExtFsExtra.pathExists(workspaceFolder.uri)) {
                const configTasks = await this.getTasksFromSwaConfig(workspaceFolder);
                const detectorTasks = await this.getTasksFromDetector(context, workspaceFolder);
                tasks.push(...configTasks, ...detectorTasks);
                context.telemetry.measurements.configCount = configTasks.length;
                context.telemetry.measurements.detectedCount = detectorTasks.length;
            }
            return tasks;
        }) ?? [];
    }

    private async getTasksFromDetector(context: IActionContext, workspaceFolder: WorkspaceFolder): Promise<Task[]> {
        const tasks: Task[] = [];

        const apiLocations = await tryGetApiLocations(context, workspaceFolder, true);
        const appFolders = await detectAppFoldersInWorkspace(context, workspaceFolder);
        const dbConfigDirPath = await getFolderContainingDbConfigFile(workspaceFolder);

        appFolders.forEach((appFolder) => {
            const buildPreset = buildPresets.find((preset) => appFolder.frameworks.find((info) => info.framework === preset.displayName));

            const appLocation = path.relative(workspaceFolder.uri.fsPath, appFolder.uri.fsPath);

            if (!buildPreset) {
                return;
            }

            if (areSupportedPaths(appLocation, dbConfigDirPath)) {
                tasks.push(this.createSwaCliTask(workspaceFolder, `start ${path.basename(appFolder.uri.fsPath)}`, {
                    context: `http://localhost:${buildPreset.port}`,
                    ...(apiLocations?.length ? { apiLocation: funcAddress } : {}),
                    appLocation,
                    run: buildPreset.startCommand ?? 'npm start',
                    ...(dbConfigDirPath ? { dataApiLocation: dbConfigDirPath } : {})
                }));
            } else {
                const paths = [appLocation, dbConfigDirPath].filter(p => !areSupportedPaths(p)).map(p => JSON.stringify(p)).join(', ');
                logSkipped(localize('skippedAppFolder', 'Skipped the SWA task for app folder "{0}" in "{1}" because these paths contain characters that can\'t be passed to a task: {2}', path.basename(appFolder.uri.fsPath), workspaceFolder.name, paths));
            }
        });

        return tasks;
    }

    private async getTasksFromSwaConfig(workspaceFolder: WorkspaceFolder): Promise<Task[]> {
        const tasks: Task[] = [];

        const swaCliConfigFile = await tryGetStaticWebAppsCliConfig(workspaceFolder?.uri);
        if (swaCliConfigFile && swaCliConfigFile.configurations) {
            Object.keys(swaCliConfigFile.configurations).forEach((configurationName: string) => {
                if (isSupportedConfigName(configurationName)) {
                    tasks.push(this.createSwaConfigTask(workspaceFolder, configurationName));
                } else {
                    logSkipped(localize('skippedConfig', 'Skipped the SWA task for configuration {0} in "{1}" because its name can\'t be passed to a task. Rename it in {2} to use it.', JSON.stringify(configurationName), workspaceFolder.name, swaCliConfigFileName));
                }
            });

            // if only one configuration present, it can be started with 'swa start'
            if (Object.keys(swaCliConfigFile.configurations).length === 1) {
                tasks.push(this.createSwaConfigTask(workspaceFolder));
            }
        }

        return tasks;
    }

    private createSwaConfigTask(workspaceFolder: WorkspaceFolder, configurationName?: string): Task {
        return new SwaTask(
            workspaceFolder,
            configurationName ? `start ${configurationName}` : 'start',
            new SwaShellExecution(configurationName ? ['start', quoteArg(configurationName)] : ['start'])
        );
    }

    private createSwaCliTask(workspaceFolder: WorkspaceFolder, label: string, options: Pick<SWACLIOptions, 'context' | 'apiLocation' | 'run' | 'appLocation' | 'dataApiLocation'>): Task {

        const addArg = <T extends Record<string, string>>(object: T, property: keyof T, name?: string): string[] => {
            const args: string[] = [];
            if (object[property]) {
                args.push(`--${name ?? property.toString()}`);
                args.push(object[property] as string);
            }
            return args;
        };

        const args: (string | ShellQuotedString)[] = [
            'start',
            ...(options.context ? [options.context] : []),
            ...(options.appLocation ? ['--app-location', quoteArg(options.appLocation)] : []),
            ...addArg(options, 'apiLocation', 'api-location'),
            ...addArg(options, 'run', 'run'),
            ...(options.dataApiLocation ? ['--data-api-location', quoteArg(options.dataApiLocation)] : []),
            // Increase devserver timeout to 3x default. See https://github.com/microsoft/vscode-azurestaticwebapps/issues/574#issuecomment-965590774
            '--devserver-timeout=90000'
        ];

        return new SwaTask(
            workspaceFolder,
            label,
            new SwaShellExecution(
                args,
                {
                    // Prevent react-scrips auto opening browser
                    env: {
                        BROWSER: 'none'
                    }
                }
            )
        );
    }
}

/*---------------------------------------------------------------------------------------------
*  Copyright (c) Microsoft Corporation. All rights reserved.
*  Licensed under the MIT License. See License.txt in the project root for license information.
*--------------------------------------------------------------------------------------------*/

import { AzExtFsExtra, callWithTelemetryAndErrorHandling, IActionContext } from "@microsoft/vscode-azext-utils";
import * as path from 'path';
import { ShellQuotedString, Task, TaskProvider, workspace, WorkspaceFolder } from "vscode";
import { buildPresets } from "../buildPresets/buildPresets";
import { tryGetApiLocations } from "../commands/createStaticWebApp/tryGetApiLocations";
import { funcAddress } from "../constants";
import { detectAppFoldersInWorkspace } from '../utils/detectorUtils';
import { quoteShellArgument, quoteShellPath, SwaShellExecution, SwaTask } from "../vsCodeConfig/tasks";
import { getFolderContainingDbConfigFile } from "./dab";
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

            if (buildPreset) {
                tasks.push(this.createSwaCliTask(workspaceFolder, `start ${path.basename(appFolder.uri.fsPath)}`, {
                    context: `http://localhost:${buildPreset.port}`,
                    ...(apiLocations?.length ? { apiLocation: funcAddress } : {}),
                    appLocation: path.relative(workspaceFolder.uri.fsPath, appFolder.uri.fsPath),
                    run: buildPreset.startCommand ?? 'npm start',
                    ...(dbConfigDirPath ? { dataApiLocation: dbConfigDirPath } : {})
                }));
            }
        });

        return tasks;
    }

    private async getTasksFromSwaConfig(workspaceFolder: WorkspaceFolder): Promise<Task[]> {
        const tasks: Task[] = [];

        const swaCliConfigFile = await tryGetStaticWebAppsCliConfig(workspaceFolder?.uri);
        if (swaCliConfigFile && swaCliConfigFile.configurations) {
            Object.keys(swaCliConfigFile.configurations).forEach((configurationName: string) => {
                // eslint-disable-next-line no-control-regex
                const hasControlCharacters: boolean = /[\u0000-\u001f\u007f]/.test(configurationName);
                if (configurationName.startsWith('-') || hasControlCharacters) {
                    return;
                }
                tasks.push(this.createSwaConfigTask(workspaceFolder, configurationName));
            });

            // if only one configuration present, it can be started with 'swa start'
            if (Object.keys(swaCliConfigFile.configurations).length === 1) {
                tasks.push(this.createSwaConfigTask(workspaceFolder));
            }
        }

        return tasks;
    }

    private createSwaConfigTask(workspaceFolder: WorkspaceFolder, configurationName?: string): Task {
        const args: (string | ShellQuotedString)[] = ['start'];
        if (configurationName) {
            args.push(quoteShellArgument(configurationName));
        }

        return new SwaTask(
            workspaceFolder,
            configurationName ? `start ${configurationName}` : 'start',
            new SwaShellExecution(args)
        );
    }

    private createSwaCliTask(workspaceFolder: WorkspaceFolder, label: string, options: Pick<SWACLIOptions, 'context' | 'apiLocation' | 'run' | 'appLocation' | 'dataApiLocation'>): Task {

        const addArg = <T extends Record<string, string>>(object: T, property: keyof T, name?: string, isPath: boolean = false): (string | ShellQuotedString)[] => {
            const args: (string | ShellQuotedString)[] = [];
            if (object[property]) {
                args.push(`--${name ?? property.toString()}`);
                const value: string = object[property] as string;
                args.push(isPath ? quoteShellPath(value) : quoteShellArgument(value));
            }
            return args;
        };

        const args: (string | ShellQuotedString)[] = [
            'start',
            ...(options.context ? [quoteShellArgument(options.context)] : []),
            ...addArg(options, 'appLocation', 'app-location', true),
            ...addArg(options, 'apiLocation', 'api-location', true),
            ...addArg(options, 'run', 'run'),
            ...addArg(options, 'dataApiLocation', 'data-api-location', true),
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

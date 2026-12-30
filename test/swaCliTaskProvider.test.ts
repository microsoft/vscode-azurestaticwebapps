/*---------------------------------------------------------------------------------------------
*  Copyright (c) Microsoft Corporation. All rights reserved.
*  Licensed under the MIT License. See License.txt in the project root for license information.
*--------------------------------------------------------------------------------------------*/

/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See LICENSE.md in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { TestOutputChannel } from '@microsoft/vscode-azext-utils';
import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { ShellExecution, ShellQuoting, Task, Uri, workspace, WorkspaceFolder } from 'vscode';
import { SwaTaskProvider } from '../src/cli/SwaCliTaskProvider';
import { isSupportedConfigName } from '../src/cli/swaTaskArgs';
import { StaticWebAppDebugProvider } from '../src/debug/StaticWebAppDebugProvider';
import { ext } from '../src/extensionVariables';
import { getWorkspaceUri } from './testUtils';

interface ITestCase {
    workspaceName: string;
    hasDabConfig?: boolean;
}

const testCases: ITestCase[] = [
    {
        workspaceName: 'react-basic-dab',
        hasDabConfig: true,
    },
    {
        workspaceName: 'react-basic',
        hasDabConfig: false,
    },
];

function verifyTaskForkWorkspace(testCase: ITestCase, task: Task) {
    const execution = task.execution as ShellExecution;
    if (testCase.hasDabConfig) {
        const message = `Expected --data-api-location argument to${testCase.hasDabConfig ? '' : ' NOT'} be present in task shell execution. Found args: ${execution.args?.map(arg => typeof arg === 'string' ? arg : arg.value).join(' ')}`;
        assert.strictEqual(execution.args?.includes('--data-api-location'), testCase.hasDabConfig, message);
    }
}

suite('SWA task provider', async () => {
    const taskProvider = new SwaTaskProvider();


    for (const testCase of testCases) {
        test(testCase.workspaceName, async () => {
            const workspaceUri = getWorkspaceUri(testCase.workspaceName);
            const workspaceFolder = workspace.getWorkspaceFolder(workspaceUri);

            if (workspaceFolder) {
                const tasks = await taskProvider.provideTasksForWorkspaceFolder(workspaceFolder);

                tasks.forEach((task) => {
                    verifyTaskForkWorkspace(testCase, task);
                });
            }
        });
    }

    suite('special characters', () => {
        const debugProvider = new StaticWebAppDebugProvider();
        let tempPath: string;
        let workspaceFolder: WorkspaceFolder;

        setup(async () => {
            tempPath = await fs.mkdtemp(path.join(os.tmpdir(), 'swa-tasks-'));
            workspaceFolder = { uri: Uri.file(tempPath), name: path.basename(tempPath), index: 0 };
        });

        teardown(async () => {
            await fs.rm(tempPath, { recursive: true, force: true });
        });

        async function writeConfigurations(...names: string[]): Promise<void> {
            const configurations = Object.fromEntries(names.map(name => [name, { appLocation: '.' }]));
            await fs.writeFile(path.join(workspaceFolder.uri.fsPath, 'swa-cli.config.json'), JSON.stringify({ configurations }));
        }

        async function writeReactApp(folderName: string): Promise<void> {
            const appPath = path.join(workspaceFolder.uri.fsPath, folderName);
            await fs.mkdir(appPath);
            await fs.copyFile(path.join(getWorkspaceUri('react-basic').fsPath, 'package.json'), path.join(appPath, 'package.json'));
        }

        async function getTasksAndPreLaunchTasks(): Promise<{ tasks: Task[], preLaunchTasks: unknown[] }> {
            const tasks = await taskProvider.provideTasksForWorkspaceFolder(workspaceFolder);
            const debugConfigs = await debugProvider.provideDebugConfigurations(workspaceFolder);
            return { tasks, preLaunchTasks: debugConfigs.map(config => config.preLaunchTask as unknown) };
        }

        test('quotes configuration names and skips unsupported ones', async () => {
            // eslint-disable-next-line no-template-curly-in-string
            await writeConfigurations('my(app)', 'app;v2', "bob's", 'bob\u2019s', 'my "app"', 'my\napp', 'app-${name}', 'app\\', '-app');
            const { tasks, preLaunchTasks } = await getTasksAndPreLaunchTasks();

            assert.deepStrictEqual(tasks.map(task => task.name), ['start my(app)', 'start app;v2']);
            assert.deepStrictEqual(tasks.map(task => (task.execution as ShellExecution).args), [
                ['start', { value: 'my(app)', quoting: ShellQuoting.Strong }],
                ['start', { value: 'app;v2', quoting: ShellQuoting.Strong }],
            ]);
            assert.deepStrictEqual(preLaunchTasks, ['swa: start my(app)', 'swa: start app;v2']);
        });

        test('keeps the unnamed task when the only configuration name is unsupported', async () => {
            await writeConfigurations('-app');
            const { tasks, preLaunchTasks } = await getTasksAndPreLaunchTasks();

            assert.deepStrictEqual(tasks.map(task => (task.execution as ShellExecution).args), [['start']]);
            assert.deepStrictEqual(preLaunchTasks, []);
        });

        test('quotes app folders and skips unsupported ones', async () => {
            await writeReactApp('my(app)');
            await writeReactApp("bob's");
            const { tasks, preLaunchTasks } = await getTasksAndPreLaunchTasks();

            assert.deepStrictEqual(tasks.map(task => task.name), ['start my(app)']);
            const args = (tasks[0].execution as ShellExecution).args ?? [];
            assert.deepStrictEqual(args[args.indexOf('--app-location') + 1], { value: 'my(app)', quoting: ShellQuoting.Strong });
            assert.deepStrictEqual(preLaunchTasks, ['swa: start my(app)']);
        });

        test('skips names with cmd.exe special characters on Windows only', () => {
            const names = ['100%', 'R&D', 'a|b', 'a<b', 'a>b', 'a^b'];
            const platform = Object.getOwnPropertyDescriptor(process, 'platform') as PropertyDescriptor;
            try {
                Object.defineProperty(process, 'platform', { ...platform, value: 'win32' });
                assert.deepStrictEqual(names.filter(isSupportedConfigName), []);
                assert.strictEqual(isSupportedConfigName('my(app)'), true);
                Object.defineProperty(process, 'platform', { ...platform, value: 'linux' });
                assert.deepStrictEqual(names.filter(isSupportedConfigName), names);
            } finally {
                Object.defineProperty(process, 'platform', platform);
            }
        });

        test('skips debug configurations with a variable in appLocation', async () => {
            // eslint-disable-next-line no-template-curly-in-string
            const configurations = { app: { appLocation: 'src' }, other: { appLocation: '${name}' } };
            await fs.writeFile(path.join(workspaceFolder.uri.fsPath, 'swa-cli.config.json'), JSON.stringify({ configurations }));
            const { tasks, preLaunchTasks } = await getTasksAndPreLaunchTasks();

            assert.deepStrictEqual(tasks.map(task => task.name), ['start app', 'start other']);
            assert.deepStrictEqual(preLaunchTasks, ['swa: start app']);
        });

        test('logs each skipped configuration once', async () => {
            const originalChannel = ext.outputChannel;
            const messages: string[] = [];
            ext.outputChannel = Object.assign(new TestOutputChannel(), { appendLog: (message: string) => messages.push(message) });
            try {
                await writeConfigurations("alice's", 'app');
                await getTasksAndPreLaunchTasks();
                await getTasksAndPreLaunchTasks();
            } finally {
                ext.outputChannel = originalChannel;
            }

            assert.strictEqual(messages.length, 1);
            assert.ok(messages[0].includes("alice's"));
        });

        test('passes a relative database folder when the workspace path has a quote', async () => {
            const folderPath = path.join(tempPath, "bob's");
            const dbFolderPath = path.join(folderPath, 'swa-db-connections');
            await fs.mkdir(dbFolderPath, { recursive: true });
            await fs.writeFile(path.join(dbFolderPath, 'staticwebapp.database.config.json'), '{}');
            workspaceFolder = { uri: Uri.file(folderPath), name: "bob's", index: 0 };
            await writeReactApp('app');
            const { tasks, preLaunchTasks } = await getTasksAndPreLaunchTasks();

            assert.deepStrictEqual(tasks.map(task => task.name), ['start app']);
            const args = (tasks[0].execution as ShellExecution).args ?? [];
            assert.deepStrictEqual(args[args.indexOf('--data-api-location') + 1], { value: 'swa-db-connections', quoting: ShellQuoting.Strong });
            assert.deepStrictEqual(preLaunchTasks, ['swa: start app']);
        });
    });
});

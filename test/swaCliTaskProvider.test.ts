/*---------------------------------------------------------------------------------------------
*  Copyright (c) Microsoft Corporation. All rights reserved.
*  Licensed under the MIT License. See License.txt in the project root for license information.
*--------------------------------------------------------------------------------------------*/

/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See LICENSE.md in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { ShellExecution, ShellQuoting, Task, Uri, workspace, WorkspaceFolder } from 'vscode';
import { SwaTaskProvider } from '../src/cli/SwaCliTaskProvider';
import { StaticWebAppDebugProvider } from '../src/debug/StaticWebAppDebugProvider';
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
        let workspaceFolder: WorkspaceFolder;

        setup(async () => {
            const folderPath = await fs.mkdtemp(path.join(os.tmpdir(), 'swa-tasks-'));
            workspaceFolder = { uri: Uri.file(folderPath), name: path.basename(folderPath), index: 0 };
        });

        teardown(async () => {
            await fs.rm(workspaceFolder.uri.fsPath, { recursive: true, force: true });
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
            await writeConfigurations('my(app)', 'app;v2', "bob's", 'bob\u2019s', 'my "app"', 'my\napp', 'app-${name}', '-app');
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
    });
});

/*---------------------------------------------------------------------------------------------
*  Copyright (c) Microsoft Corporation. All rights reserved.
*  Licensed under the MIT License. See License.txt in the project root for license information.
*--------------------------------------------------------------------------------------------*/

/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See LICENSE.md in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as assert from 'assert';
import { ShellExecution, ShellQuoting, Task, workspace } from 'vscode';
import { SwaTaskProvider } from '../src/cli/SwaCliTaskProvider';
import { quoteShellPath } from '../src/vsCodeConfig/tasks';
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
    {
        workspaceName: 'vanilla-basic',
        hasDabConfig: false,
    },
];

function verifyTaskForkWorkspace(testCase: ITestCase, task: Task) {
    const execution = task.execution as ShellExecution;
    if (testCase.hasDabConfig) {
        const message = `Expected --data-api-location argument to${testCase.hasDabConfig ? '' : ' NOT'} be present in task shell execution. Found args: ${execution.args?.join(' ')}`;
        assert.strictEqual(execution.args?.includes('--data-api-location'), testCase.hasDabConfig, message);
    }
}

suite('SWA task provider', async () => {
    const taskProvider = new SwaTaskProvider();

    test('quotes paths and normalizes leading-dash values', () => {
        assert.deepStrictEqual(quoteShellPath('-app; touch unexpected'), {
            value: './-app; touch unexpected',
            quoting: ShellQuoting.Strong
        });
    });

    for (const testCase of testCases) {
        test(testCase.workspaceName, async () => {
            const workspaceUri = getWorkspaceUri(testCase.workspaceName);
            const workspaceFolder = workspace.getWorkspaceFolder(workspaceUri);

            if (workspaceFolder) {
                const tasks = await taskProvider.provideTasksForWorkspaceFolder(workspaceFolder);

                tasks.forEach((task) => {
                    verifyTaskForkWorkspace(testCase, task);
                });

                if (testCase.workspaceName === 'vanilla-basic') {
                    const configTask = tasks.find((task) => task.name === 'start app');
                    assert.ok(configTask, 'Expected task for the valid SWA CLI configuration.');
                    const args = (configTask.execution as ShellExecution).args ?? [];
                    assert.strictEqual(args[0], 'start');
                    assert.deepStrictEqual(args[1], { value: 'app', quoting: ShellQuoting.Strong });
                    assert.ok(!tasks.some((task) => task.name === 'start --run=BENIGN_FLAG'), 'Option-like configuration names must not become task arguments.');
                }
            }
        });
    }
});

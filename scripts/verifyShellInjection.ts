/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See LICENSE.md in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as assert from 'assert';
import { cpUtils } from '../src/utils/cpUtils';

async function main(): Promise<void> {
    const argument: string = process.platform === 'win32' ?
        '& echo SWA_SHELL_PROBE_INJECTED' :
        '$(printf SWA_SHELL_PROBE_INJECTED)';
    const result = await cpUtils.tryExecuteCommand(
        undefined,
        undefined,
        'node',
        '-e',
        'process.stdout.write(process.argv[1])',
        argument
    );

    assert.strictEqual(result.code, 0, result.cmdOutputIncludingStderr);
    assert.strictEqual(result.cmdOutput, argument, `Argument was interpreted by a shell: ${result.cmdOutput}`);
    console.log('PASS: shell metacharacters were passed as a literal argument.');
}

void main();

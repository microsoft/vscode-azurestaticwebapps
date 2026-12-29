/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See LICENSE.md in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as assert from 'assert';
import { cpUtils } from '../src/utils/cpUtils';

suite('cpUtils', () => {
    test('passes shell metacharacters to commands as literal arguments', async () => {
        const argument = '$(printf injected); literal';
        const result = await cpUtils.tryExecuteCommand(
            undefined,
            undefined,
            process.execPath,
            '-e',
            'process.stdout.write(process.argv[1])',
            argument
        );

        assert.strictEqual(result.code, 0);
        assert.strictEqual(result.cmdOutput, argument);
    });
});

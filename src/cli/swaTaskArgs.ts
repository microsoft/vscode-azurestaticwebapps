/*---------------------------------------------------------------------------------------------
*  Copyright (c) Microsoft Corporation. All rights reserved.
*  Licensed under the MIT License. See License.txt in the project root for license information.
*--------------------------------------------------------------------------------------------*/

import { ShellQuotedString, ShellQuoting } from "vscode";

/**
 * Text that VS Code can't pass to a task unchanged: quotes (PowerShell also treats curly quotes as quotes),
 * control characters, and `${`, which starts a task variable.
 */
const unsupportedText: RegExp = /['"\u2018-\u201F\p{Cc}]|\$\{/u;

export function quoteArg(value: string): ShellQuotedString {
    return { value, quoting: ShellQuoting.Strong };
}

/**
 * Whether a task can pass this configuration name to `swa start`. The CLI parses a leading `-` as an option.
 */
export function isSupportedConfigName(name: string): boolean {
    return !name.startsWith('-') && !unsupportedText.test(name);
}

/**
 * Whether a task can pass all of these paths to `swa start`. Paths that aren't set are ignored.
 */
export function areSupportedPaths(...paths: (string | undefined)[]): boolean {
    return paths.every(p => !p || !unsupportedText.test(p));
}

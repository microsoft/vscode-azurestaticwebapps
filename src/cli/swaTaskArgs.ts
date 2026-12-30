/*---------------------------------------------------------------------------------------------
*  Copyright (c) Microsoft Corporation. All rights reserved.
*  Licensed under the MIT License. See License.txt in the project root for license information.
*--------------------------------------------------------------------------------------------*/

import { ShellQuotedString, ShellQuoting } from "vscode";
import { ext } from "../extensionVariables";

/**
 * Text that VS Code can't pass to a task unchanged: quotes (PowerShell also treats curly quotes as quotes),
 * control characters, a trailing backslash, which can escape the closing quote, and `${`, which starts a variable.
 */
const unsupportedText: RegExp = /['"\u2018-\u201F\p{Cc}]|\\$|\$\{/u;

/**
 * cmd.exe expands `%NAME%` even inside quotes, and PowerShell can drop the quotes around the others when it runs `swa.cmd`.
 */
const unsupportedWindowsText: RegExp = /[%&|<>^]/;

const loggedMessages = new Set<string>();

export function quoteArg(value: string): ShellQuotedString {
    return { value, quoting: ShellQuoting.Strong };
}

/**
 * Whether a task can pass this configuration name to `swa start`. The CLI parses a leading `-` as an option.
 */
export function isSupportedConfigName(name: string): boolean {
    return !name.startsWith('-') && isSupportedText(name);
}

/**
 * Whether a task can pass all of these paths to `swa start`. Paths that aren't set are ignored.
 */
export function areSupportedPaths(...paths: (string | undefined)[]): boolean {
    return paths.every(p => !p || isSupportedText(p));
}

/**
 * Whether VS Code would replace part of this text when it resolves variables such as `${workspaceFolder}`.
 */
export function hasVariable(text: string): boolean {
    return text.includes('${');
}

/**
 * Logs why a task or debug configuration isn't offered. VS Code asks for them often, so each message is logged once.
 */
export function logSkipped(message: string): void {
    if (!loggedMessages.has(message)) {
        loggedMessages.add(message);
        ext.outputChannel.appendLog(message);
    }
}

function isSupportedText(text: string): boolean {
    return !unsupportedText.test(text) && !(process.platform === 'win32' && unsupportedWindowsText.test(text));
}

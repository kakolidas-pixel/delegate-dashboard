/** Framework-free helpers. In React, call them in an effect or port them. */
export type Posture = 'absent' | 'present' | 'voting' | 'raised' | 'floor';
/** Markup for one placard. Call fit() after inserting it. */
export function placard(name: string, posture?: Posture, options?: { full?: string; w?: string; button?: boolean }): string;
export function setPosture(el: HTMLElement, posture: Posture): void;
/** Sets each name's width axis so it fills its card. Run after render and on resize. */
export function fit(root?: ParentNode): void;
/** Two-press confirmation. Text comes from the label, data-again and data-done. */
export function gavel(el: HTMLElement, act?: () => void): void;
/** Draws one timer state from server time, in seconds. */
export function paintTime(el: HTMLElement, left: number, total: number, paused?: boolean): void;
/** Preview clock. Do not use in production: the server owns the time. */
export function runTime(el: HTMLElement, total: number, from?: number): { left: number; set(v: number): void; toggle(): boolean; stop(): void };
export function knock(el: HTMLElement): void;
/** Folds the wall to a new scene. Pass trusted markup only; escape names with esc(). */
export function turn(stage: HTMLElement, html: string): HTMLElement;
export function glyph(name: string, size?: number): string;
export function esc(text: string): string;

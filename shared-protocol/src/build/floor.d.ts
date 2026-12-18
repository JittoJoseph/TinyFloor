// Types for floor.js, which the lab's pages load as plain JavaScript too.
export function buildFloor(byId: Map<string, any>, shell: any, layout: any): any[];
export function bake(byId: Map<string, any>, shell: any, layout: any, options?: { version?: number; theme?: string }): any;
export function officeFloor(byId: Map<string, any>, template: any, changes?: Record<string, any>): any[];
export function checkTemplate(byId: Map<string, any>, template: any): string[];
export function seatsOf(pieces: any[]): Array<{ key: string; x: number; y: number; dir: "up" | "down" }>;
export function solidsOf(pieces: any[]): Array<[number, number, number, number]>;
export function topWalls(shell: any): Array<{ x: number; y: number; length: number }>;
export function sideWalls(shell: any): Array<{ x: number; y: number; length: number; side: "left" | "right" }>;
export const DESK_STEP: number;
export function clusterSize(size?: { cols?: number; sides?: number }): { cols: number; sides: number };

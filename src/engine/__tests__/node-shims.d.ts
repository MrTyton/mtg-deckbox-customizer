// Minimal Node typings for the engine tests (no @types/node dependency).
declare module 'node:fs' {
  export function readFileSync(path: string): Uint8Array & { buffer: ArrayBuffer; byteOffset: number; byteLength: number };
  export function readFileSync(path: string, encoding: string): string;
}
declare module 'node:path' {
  export function resolve(...parts: string[]): string;
  export function join(...parts: string[]): string;
}
declare const __dirname: string;

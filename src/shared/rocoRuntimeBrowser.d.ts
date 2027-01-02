export function resolveBridge(): ((op: string, args: unknown[]) => unknown) | null;
export function initBridge(): Promise<((op: string, args: unknown[]) => unknown) | null>;

import { invokeOrThrow, RocoBridgeError } from './rustBridge';
import type { WorkflowTrade } from './eggWorkflow';

const taskInput = (trade: WorkflowTrade) => ({
  supplierAccountId: trade.supplierAccountId, demanderAccountId: trade.demanderAccountId,
  initiatorAccountId: trade.initiatorAccountId, status: trade.status, placed: trade.placed,
  legacy: trade.legacy, line: !!trade.line, returnLine: !!trade.returnLine,
  returnPlaced: trade.returnPlaced, giveEggId: trade.giveEggId, returnEggId: trade.returnEggId,
});

export const eggTaskReady = (trade: WorkflowTrade): boolean =>
  {
  const result = invokeOrThrow('eggTaskReady', [taskInput(trade)]);
  if (typeof result === 'boolean') return result;
  throw new RocoBridgeError('eggTaskReady', 'invalid-result');
};

export function eggTaskNeedsPlacement(trade: WorkflowTrade, accountId: string): boolean {
  const result = invokeOrThrow('eggTaskNeedsPlacement', [taskInput(trade), accountId]);
  if (typeof result === 'boolean') return result;
  throw new RocoBridgeError('eggTaskNeedsPlacement', 'invalid-result');
}

export function eggTaskActionable(trade: WorkflowTrade, accountId: string): boolean {
  const result = invokeOrThrow('eggTaskActionable', [taskInput(trade), accountId]);
  if (typeof result === 'boolean') return result;
  throw new RocoBridgeError('eggTaskActionable', 'invalid-result');
}

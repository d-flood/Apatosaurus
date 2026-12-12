import type { CollationPhase } from './collation-types';
interface CommandEntry {
	type: string;
	undo: () => void;
	redo: () => void;
	description: string;
	phase: CollationPhase;
}

type PendingCommandEntry = Omit<CommandEntry, 'phase'>;

export function createCommandHistory(
	readPhase: () => CollationPhase,
	setPhase: (p: CollationPhase) => void,
	markUnsaved: () => void
) {
	let commandHistory = $state.raw<CommandEntry[]>([]);
	let commandIndex = $state(-1);
	function pushCommand(cmd: PendingCommandEntry) {
		commandHistory = [
			...commandHistory.slice(0, commandIndex + 1),
			{ ...cmd, phase: readPhase() },
		].slice(-100);
		commandIndex = commandHistory.length - 1;
		markUnsaved();
	}

	function undo() {
		if (commandIndex < 0) return;
		const command = commandHistory[commandIndex];
		setPhase(command.phase);
		command.undo();
		commandIndex--;
		markUnsaved();
	}

	function redo() {
		if (commandIndex >= commandHistory.length - 1) return;
		commandIndex++;
		const command = commandHistory[commandIndex];
		setPhase(command.phase);
		command.redo();
		markUnsaved();
	}

	return {
		pushCommand,
		undo,
		redo,
		get canUndo() {
			return commandIndex >= 0;
		},
		get canRedo() {
			return commandIndex < commandHistory.length - 1;
		},
		reset() {
			commandHistory = [];
			commandIndex = -1;
		},
	};
}

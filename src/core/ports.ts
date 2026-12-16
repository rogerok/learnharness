import type {
	CoverageEntry,
	EvidenceEvent,
	ExtractionRunUsage,
	GraphChain,
	GraphNode,
	MisconceptionEvent,
	NotesSource,
	Position,
	SandboxRecord,
	SessionCheckpoint,
} from "./contracts.ts";
import type { SourceOrganization } from "./source-organization.ts";

export interface ChatMetadata {
	id: string;
	title: string;
	createdAt: string;
	updatedAt: string;
}

export interface ChatStore {
	getChat(id: string): ChatMetadata | null;
	listChats(): ChatMetadata[];
}

export interface GraphStore {
	appendNode(node: GraphNode): void;
	readNodes(): GraphNode[];
	appendChain(assertion: GraphChain): void;
	readChains(): GraphChain[];
	appendCheckpoint(checkpoint: SessionCheckpoint): void;
	readCheckpoints(): SessionCheckpoint[];
	appendCoverage(entry: CoverageEntry): void;
	readCoverage(): CoverageEntry[];
	upsertSource(source: NotesSource): void;
	readSources(): NotesSource[];
	deleteSources(ids: ReadonlySet<string>): number;
	appendSourceUsage(id: string, entry: ExtractionRunUsage): void;
	readPositions(): Record<string, Position>;
	writePositions(positions: Record<string, Position>): void;
	rewriteLedgers(next: {
		nodes?: GraphNode[];
		chains?: GraphChain[];
		coverage?: CoverageEntry[];
		checkpoints?: SessionCheckpoint[];
	}): void;
}

export interface SourceOrganizationStore {
	read(): SourceOrganization;
	write(state: SourceOrganization): void;
}

export interface CognitiveStore {
	appendEvidence(event: EvidenceEvent): void;
	readEvidence(): EvidenceEvent[];
	appendMisconceptionEvent(event: MisconceptionEvent): void;
	readMisconceptionEvents(): MisconceptionEvent[];
}

export interface SandboxStore {
	saveSandbox(record: SandboxRecord): SandboxRecord;
	getSandbox(id: string): SandboxRecord | null;
}

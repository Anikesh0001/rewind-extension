import type { eventWithTime } from '@rrweb/types';

export type Locator = {
	by: 'testid' | 'role' | 'label' | 'placeholder' | 'text' | 'css';
	value: string;
	role?: string;
	/** Position among the elements that match, when more than one does */
	nth?: number;
};

export type Step =
	| { kind: 'load'; t: number; url: string; how: 'navigate' | 'reload' | 'back_forward' | 'already-open' }
	| { kind: 'click'; t: number; target: Locator; at?: { x: number; y: number } }
	| { kind: 'check' | 'uncheck' | 'enter'; t: number; target: Locator }
	| { kind: 'fill'; t: number; target: Locator; value: string; secret?: string }
	| { kind: 'select'; t: number; target: Locator; values: string[] };

export type LogEntry = { t: number; level: 'error' | 'warn' | 'info' | 'exception'; text: string; stack?: string };

export type NetEntry = {
	t: number;
	ms: number;
	method: string;
	url: string;
	/** 0 when the request failed without a response */
	status: number;
	contentType?: string;
	/** Only of text and JSON responses, with secrets redacted */
	body?: string;
	truncated?: boolean;
	redacted?: boolean;
};

/** What the content script sends: one kind of thing per entry */
export type Entry =
	| { type: 'dom'; t: number; data: eventWithTime }
	| { type: 'step'; t: number; data: Step }
	| { type: 'log'; t: number; data: LogEntry }
	| { type: 'net'; t: number; data: NetEntry };

export type Recording = {
	version: 1;
	savedAt: number;
	title: string;
	url: string;
	userAgent: string;
	viewport: { width: number; height: number };
	start: number;
	end: number;
	/** The problem that was chosen, when there can be more than one */
	at?: number;
	dom: eventWithTime[];
	steps: Step[];
	logs: LogEntry[];
	net: NetEntry[];
};

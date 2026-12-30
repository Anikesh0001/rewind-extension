import { addBatch, forgetAllTabs, forgetTab, prune, readBatches, save } from './lib/db.ts';
import { KEEP_MS, SNAPSHOT_EVERY_MS, buildRecording } from './lib/trim.ts';

const FILES = { ISOLATED: 'content.js', MAIN: 'page.js' } as const;
let prunedAt = 0;

const patternOf = (url: string) => {
	const { protocol, hostname } = new URL(url);
	return `${protocol}//${hostname}/*`;
};
const idsOf = (pattern: string) => [`content ${pattern}`, `page ${pattern}`];

async function isOn(url: string): Promise<boolean> {
	const ids = idsOf(patternOf(url));
	return (await chrome.scripting.getRegisteredContentScripts({ ids })).length === 2;
}

/** The popup has asked for the permission: only a click there can */
async function turnOn(tabId: number, url: string) {
	const pattern = patternOf(url);
	if (!(await isOn(url))) {
		const [content, page] = idsOf(pattern);
		const common = { matches: [pattern], runAt: 'document_start' as const };
		await chrome.scripting.registerContentScripts([
			{ ...common, id: content, js: [FILES.ISOLATED], world: 'ISOLATED' },
			{ ...common, id: page, js: [FILES.MAIN], world: 'MAIN' },
		]);
	}
	for (const world of ['ISOLATED', 'MAIN'] as const) {
		await chrome.scripting.executeScript({ target: { tabId }, files: [FILES[world]], world, injectImmediately: true });
	}
	await showBadge(tabId, true);
}

async function turnOff(url: string) {
	const pattern = patternOf(url);
	if (await isOn(url)) await chrome.scripting.unregisterContentScripts({ ids: idsOf(pattern) });
	for (const tab of await chrome.tabs.query({ url: pattern })) {
		if (tab.id === undefined) continue;
		await chrome.tabs.sendMessage(tab.id, { type: 'stop' }).catch(() => {});
		await forgetTab(tab.id);
		await showBadge(tab.id, false);
	}
	await chrome.permissions.remove({ origins: [pattern] }).catch(() => {});
}

async function showBadge(tabId: number, on: boolean) {
	await chrome.action.setBadgeBackgroundColor({ tabId, color: '#e5484d' });
	await chrome.action.setBadgeText({ tabId, text: on ? '●' : '' });
}

async function saveTab(tabId: number): Promise<string> {
	// Asks for what the page has not sent yet. No answer: the page is not recorded
	const info = await chrome.tabs.sendMessage(tabId, { type: 'flush' }).catch(() => undefined);
	if (!info) throw new Error('This tab is not being recorded. Turn Rewind on for the site first.');
	const recording = buildRecording(await readBatches(tabId), { ...info, now: Date.now() });
	if (!recording) throw new Error('There is nothing to replay yet. Use the page for a moment and try again.');
	const id = await save(recording);
	await chrome.tabs.create({ url: chrome.runtime.getURL(`viewer.html?id=${id}`) });
	return id;
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
	const answer = (work: Promise<unknown>) => {
		work.then(
			value => reply({ ok: true, value }),
			error => reply({ ok: false, error: error instanceof Error ? error.message : String(error) })
		);
		return true;
	};
	const tabId = sender.tab?.id;
	if (message?.type === 'entries') {
		if (tabId === undefined || !Array.isArray(message.entries)) return;
		return answer(
			(async () => {
				await addBatch(tabId, message.entries);
				if (Date.now() - prunedAt < 10_000) return;
				prunedAt = Date.now();
				// One more snapshot than the two minutes, as a replay starts at a snapshot
				await prune(Date.now() - KEEP_MS - 2 * SNAPSHOT_EVERY_MS);
			})()
		);
	}
	// The rest is for the pages of the extension, not for a content script
	if (!sender.url?.startsWith(chrome.runtime.getURL(''))) return;
	if (message?.type === 'isOn') return answer(isOn(message.url));
	if (message?.type === 'on') return answer(turnOn(message.tabId, message.url));
	if (message?.type === 'off') return answer(turnOff(message.url));
	if (message?.type === 'save') return answer(saveTab(message.tabId));
});

chrome.commands.onCommand.addListener(async (command, tab) => {
	if (command !== 'save' || tab?.id === undefined) return;
	try {
		await saveTab(tab.id);
	} catch {
		await chrome.action.setBadgeText({ tabId: tab.id, text: '!' });
		await chrome.action.setTitle({ tabId: tab.id, title: 'Rewind is not recording this tab. Click to turn it on.' });
	}
});

chrome.tabs.onUpdated.addListener(async (tabId, change, tab) => {
	// Without the permission for the site there is no tab.url here
	if (change.status !== 'loading' || !tab.url || !/^https?:/.test(tab.url)) return;
	if (await isOn(tab.url)) await showBadge(tabId, true);
});
chrome.tabs.onRemoved.addListener(tabId => void forgetTab(tabId));
// The ids of tabs start again with the browser
chrome.runtime.onStartup.addListener(() => void forgetAllTabs());

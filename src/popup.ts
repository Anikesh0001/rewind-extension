import { listSaved, removeSaved } from './lib/db.ts';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const status = $('status');
const saveButton = $<HTMLButtonElement>('save');
const scrubButton = $<HTMLButtonElement>('scrub');
const toggle = $<HTMLButtonElement>('toggle');

async function ask<T>(message: object): Promise<T> {
	const answer = await chrome.runtime.sendMessage(message);
	if (!answer?.ok) throw new Error(answer?.error ?? 'Rewind did not answer. Try again.');
	return answer.value;
}

function act(button: HTMLButtonElement, work: () => Promise<unknown>) {
	button.onclick = async () => {
		$('error').hidden = true;
		button.disabled = true;
		try {
			await work();
		} catch (error) {
			$('error').textContent = error instanceof Error ? error.message : String(error);
			$('error').hidden = false;
		}
		button.disabled = false;
	};
}

async function currentTab() {
	// The tests open this page in a tab and say which tab it is about
	const given = new URLSearchParams(location.search).get('tab');
	if (given) return chrome.tabs.get(Number(given));
	return (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
}

async function show() {
	const tab = await currentTab();
	const url = tab?.url;
	if (!url || !/^https?:/.test(url) || tab.id === undefined) {
		status.textContent = 'Rewind works on websites. Open one and come back.';
		return;
	}
	const { hostname, protocol } = new URL(url);
	const on = await ask<boolean>({ type: 'isOn', url });
	status.textContent = on
		? `Keeping the last 2 minutes of ${hostname}, only on this computer.`
		: `Rewind is off on ${hostname}. It records nothing until you turn it on.`;
	// What is kept, before the click that allows it
	$('about').hidden = on;
	saveButton.hidden = !on;
	scrubButton.hidden = !on;
	$('tip').hidden = !on;
	toggle.hidden = false;
	toggle.className = on ? '' : 'primary';
	toggle.textContent = on ? 'Turn off on this site' : 'Turn on for this site';
	act(saveButton, async () => {
		await ask({ type: 'save', tabId: tab.id });
	});
	act(scrubButton, async () => {
		await ask({ type: 'scrub', tabId: tab.id });
		window.close();
	});
	act(toggle, async () => {
		if (on) {
			await ask({ type: 'off', url });
		} else {
			const allowed = await chrome.permissions.request({ origins: [`${protocol}//${hostname}/*`] });
			if (!allowed) throw new Error(`Without access to ${hostname} there is nothing to record.`);
			await ask({ type: 'on', tabId: tab.id, url });
		}
		await show();
	});
}

async function showRecent() {
	const saved = (await listSaved()).slice(0, 5);
	$('recent').hidden = !saved.length;
	$('recent').querySelector('ul')!.replaceChildren(
		...saved.map(({ id, title, url, savedAt }) => {
			const li = document.createElement('li');
			const a = document.createElement('a');
			a.href = `viewer.html?id=${id}`;
			a.target = '_blank';
			a.textContent = `${new Date(savedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}  ${title || url}`;
			const remove = document.createElement('button');
			remove.textContent = '×';
			remove.ariaLabel = `Delete ${title || url}`;
			remove.onclick = async () => {
				await removeSaved(id);
				await showRecent();
			};
			li.append(a, remove);
			return li;
		})
	);
}

show().catch(error => (status.textContent = String(error.message ?? error)));
void showRecent();

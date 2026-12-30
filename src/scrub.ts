/* The past of the page, drawn over it. Runs in a frame of the extension: the page cannot look inside */
import type { FromFrame, ToFrame } from './overlay.ts';
import { createPast } from './lib/past.ts';
import { generateTest } from './lib/playwright.ts';
import { type Point, activity, createWarp, findSparks, mousePath, mouseToUnit } from './lib/scrub.ts';
import { describeStep } from './lib/steps.ts';
import { buildRecording, cutAt } from './lib/trim.ts';
import type { Entry, Recording } from './lib/types.ts';

const $ = (id: string) => document.getElementById(id)!;
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const BAR = { side: 32, bottom: 34, height: 40 };
/** This close to a spark, the playhead is pulled to it */
const MAGNET_PX = 16;
const TRAIL_MS = 1800;
/** How much of the window the past takes, which leaves room for the timeline */
const FAR = 0.83;

/** What was recorded of this tab. It comes in parts, as one message has a maximum size */
function loadRecording(): Promise<Recording | undefined> {
	return new Promise((resolve, reject) => {
		const port = chrome.runtime.connect({ name: 'scrub' });
		const entries: Entry[] = [];
		port.onDisconnect.addListener(() => reject(new Error('Rewind did not answer.')));
		port.onMessage.addListener(message => {
			if (message.entries) for (const entry of message.entries) entries.push(entry);
			if (message.done) resolve(buildRecording(entries, message.done));
		});
	});
}

function scrub(rec: Recording, port: MessagePort) {
	const say = (message: FromFrame) => port.postMessage(message);
	const sparks = findSparks(rec);
	const { path, clicks } = mousePath(rec);
	const warp = createWarp([...rec.dom.map(e => e.timestamp), ...rec.steps.map(s => s.t), ...sparks.map(s => s.t)], rec.start, rec.end);
	const bars = activity(rec, warp, 120);
	const heights = bars.map(() => 0);

	const past = $('past');
	const halo = $('halo');
	const glow = $('glow');
	// A letter is a moment of its own. Other changes are one when no pixel of the timeline is between them
	const pages = createPast(rec, past, (a, b) => Math.floor(warp.toUnit(a) * 500) === Math.floor(warp.toUnit(b) * 500));
	let scale = 1;
	/** 0 is now, where the page has its own place. 1 is the past, where it is further away */
	let depth = 0;
	const size = () => 1 - (1 - FAR) * depth;
	const left = () => (innerWidth * (1 - size())) / 2;
	const top = () => 14 * depth;
	const onScreen = (p: Point) => ({ x: left() + p.x * scale * size(), y: top() + p.y * scale * size() });
	const stars = Array.from({ length: calm ? 0 : 170 }, () => ({ x: Math.random(), y: Math.random(), z: 0.15 + Math.random() ** 2 }));
	let width = 0;
	const fit = () => {
		scale = innerWidth / width;
		past.style.setProperty('--scale', String(Math.abs(scale - 1) < 0.002 ? 1 : scale));
	};

	const canvas = $('light') as HTMLCanvasElement;
	const c = canvas.getContext('2d')!;
	const resize = () => {
		canvas.width = innerWidth * devicePixelRatio;
		canvas.height = innerHeight * devicePixelRatio;
		if (width) fit();
	};
	addEventListener('resize', resize);

	let startX = innerWidth;
	/** Where the playhead should be, and where it is */
	let target = 1;
	let u = 1;
	let speed = 0;
	let shown = -1;
	let stay = false;
	/** Nothing is drawn while the test flies out */
	let leaving = false;
	let closing = false;
	/** On the way back to now, after which this is called */
	let landed: (() => void) | undefined;
	/** A jump or the wheel moved the playhead: the mouse takes over again when it moves far enough */
	let mouseX = 0;
	const barWidth = () => innerWidth - 2 * BAR.side;
	const magnet = (unit: number) => {
		const near = sparks.map(s => warp.toUnit(s.t)).filter(s => Math.abs(s - unit) * barWidth() < MAGNET_PX);
		return near.length ? near.reduce((a, b) => (Math.abs(a - unit) < Math.abs(b - unit) ? a : b)) : unit;
	};
	const sparkAt = (unit: number) => sparks.find(s => Math.abs(warp.toUnit(s.t) - unit) < 1e-6);

	function render(t: number) {
		if (t === shown) return;
		shown = t;
		const now = pages.show(t);
		if (now === width) return;
		width = now;
		fit();
	}

	type Mote = { x: number; y: number; vx: number; vy: number; life: number; hue: string };
	const motes: Mote[] = [];
	function burst(x: number, y: number, hue: string, count: number, force: number) {
		if (calm) return;
		for (let i = 0; i < count && motes.length < 400; i++) {
			const angle = Math.random() * Math.PI * 2;
			const v = Math.random() * force;
			motes.push({ x, y, vx: Math.cos(angle) * v, vy: Math.sin(angle) * v, life: 1, hue });
		}
	}

	/** The mouse between two recorded points */
	function mouseAt(t: number): Point | undefined {
		const next = path.findIndex(p => p.t > t);
		if (next === 0) return;
		if (next === -1) return path.at(-1);
		const [a, b] = [path[next - 1], path[next]];
		const k = b.t - a.t > 500 ? 0 : (t - a.t) / (b.t - a.t);
		return { t, x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k };
	}

	/** The window around the page: stars that pass by as time does */
	function drawSpace(moved: number) {
		const [x, y, w, h] = [left(), top(), innerWidth * size(), innerHeight * size()];
		c.save();
		c.beginPath();
		c.rect(0, 0, innerWidth, innerHeight);
		c.roundRect(x, y, w, h, 16 * depth);
		c.clip('evenodd');
		c.lineCap = 'round';
		for (const star of stars) {
			star.x = (star.x - moved * star.z * 2.5 + 10) % 1;
			const long = Math.min(260, Math.abs(moved) * 14_000 * star.z);
			c.strokeStyle = `hsl(${star.z > 0.7 ? 42 : 258} 100% 85% / ${(star.y > 0.84 ? 0.35 : 1) * depth * (0.25 + 0.7 * star.z)})`;
			c.lineWidth = 0.8 + 1.8 * star.z;
			c.beginPath();
			c.moveTo(star.x * innerWidth, star.y * innerHeight);
			c.lineTo(star.x * innerWidth + Math.sign(moved || 1) * long + 0.1, star.y * innerHeight);
			c.stroke();
		}
		c.restore();
	}

	/** The past is dark, and the mouse of then carries a light */
	function drawNight(mouse?: { x: number; y: number }) {
		const [x, y, w, h] = [left(), top(), innerWidth * size(), innerHeight * size()];
		c.save();
		c.beginPath();
		c.roundRect(x, y, w, h, 16 * depth);
		c.clip();
		const night = 0.76 * depth;
		if (mouse) {
			const light = c.createRadialGradient(mouse.x, mouse.y, 40, mouse.x, mouse.y, Math.max(300, w * 0.36));
			light.addColorStop(0, `rgb(255 178 36 / ${0.1 * depth})`);
			light.addColorStop(0.35, `rgb(40 26 40 / ${0.12 * depth})`);
			light.addColorStop(1, `rgb(9 8 26 / ${night})`);
			c.fillStyle = light;
		} else c.fillStyle = `rgb(9 8 26 / ${night})`;
		c.fillRect(x, y, w, h);
		c.restore();
	}

	function drawTrail(t: number, now: Point) {
		const points = [now, ...path.filter(p => p.t <= t && p.t > t - TRAIL_MS).reverse()];
		// A curve through the points, in pieces that are too short to see
		const curve: Point[] = [];
		for (let i = 0; i < points.length - 1; i++) {
			const [p0, p1, p2, p3] = [points[i - 1] ?? points[i], points[i], points[i + 1], points[i + 2] ?? points[i + 1]];
			const pieces = Math.min(24, Math.ceil(Math.hypot(p2.x - p1.x, p2.y - p1.y) / 7));
			for (let j = 0; j < pieces; j++) {
				const k = j / pieces;
				const at = (a: number, b: number, d: number, e: number) =>
					0.5 * (2 * b + (d - a) * k + (2 * a - 5 * b + 4 * d - e) * k * k + (3 * b - a - 3 * d + e) * k * k * k);
				curve.push({ t: p1.t + (p2.t - p1.t) * k, ...onScreen({ t, x: at(p0.x, p1.x, p2.x, p3.x), y: at(p0.y, p1.y, p2.y, p3.y) }) });
			}
		}
		c.lineCap = 'butt';
		c.lineJoin = 'round';
		for (const [width, alpha] of [[26, 0.1], [13, 0.22], [6, 0.6], [2, 1]]) {
			for (let i = 1; i < curve.length; i++) {
				const age = (t - curve[i].t) / TRAIL_MS;
				if (age >= 1) break;
				const light = width === 2 ? 92 : 62;
				// From gold through pink to violet
				c.strokeStyle = `hsl(${40 - 130 * age} 100% ${light}% / ${alpha * (1 - age)})`;
				c.lineWidth = width * (1 - age * 0.75);
				c.beginPath();
				c.moveTo(curve[i - 1].x, curve[i - 1].y);
				c.lineTo(curve[i].x, curve[i].y);
				c.stroke();
			}
		}
	}

	function drawCursor(p: { x: number; y: number }) {
		c.save();
		c.translate(p.x, p.y);
		c.shadowColor = '#ffb224';
		c.shadowBlur = 18;
		c.fillStyle = '#fff';
		c.strokeStyle = '#1b1300';
		c.lineWidth = 1.5;
		c.beginPath();
		for (const [x, y] of [[0, 0], [0, 19], [5, 14.5], [8.5, 22], [12, 20.5], [8.500, 13], [15, 13]]) c.lineTo(x, y);
		c.closePath();
		c.fill();
		c.shadowBlur = 0;
		c.stroke();
		c.restore();
	}

	function drawBar(head: number, time: number) {
		const y = innerHeight - BAR.bottom - BAR.height / 2;
		const step = barWidth() / bars.length;
		bars.forEach((bar, i) => {
			const x = BAR.side + step * (i + 0.5);
			const near = Math.max(0, 1 - Math.abs(x - head) / 110);
			const want = 4 + bar * 20 + near * near * 22;
			heights[i] += (want - heights[i]) * (calm ? 1 : 0.25);
			c.fillStyle = x <= head ? `rgb(255 178 36 / ${0.45 + 0.55 * near})` : `rgb(150 160 180 / ${0.3 + 0.4 * near})`;
			c.beginPath();
			c.roundRect(x - Math.min(2, step / 3), y - heights[i] / 2, Math.min(4, step / 1.5), heights[i], 2);
			c.fill();
		});
		for (const spark of sparks) {
			const x = BAR.side + warp.toUnit(spark.t) * barWidth();
			const pulse = calm ? 0.5 : 0.5 + 0.5 * Math.sin(time / 220 + spark.t);
			const glow = c.createRadialGradient(x, y, 0, x, y, 20 + 8 * pulse);
			glow.addColorStop(0, 'rgb(255 99 105 / .95)');
			glow.addColorStop(0.25, 'rgb(255 99 105 / .5)');
			glow.addColorStop(1, 'rgb(255 99 105 / 0)');
			c.fillStyle = glow;
			c.fillRect(x - 30, y - 30, 60, 60);
			c.fillStyle = '#fff';
			c.beginPath();
			c.arc(x, y, 3, 0, 7);
			c.fill();
			if (!calm && Math.random() < 0.12) motes.push({ x, y, vx: (Math.random() - 0.5) * 1.5, vy: -1 - Math.random() * 2, life: 1, hue: '255 99 105' });
		}
		c.fillStyle = '#fff';
		c.shadowColor = '#ffb224';
		c.shadowBlur = 14;
		c.fillRect(head - 1, y - 26, 2, 52);
		c.shadowBlur = 0;
	}

	function place(el: HTMLElement, x: number) {
		const half = el.offsetWidth / 2;
		el.style.transform = `translateX(${Math.round(Math.min(innerWidth - half * 2 - 12, Math.max(12, x - half)))}px)`;
	}

	let lastSpark: unknown;
	let last = performance.now();
	function draw(time: number) {
		if (leaving) return;
		// The time of a frame can be before the call that asked for it
		const dt = Math.min(50, Math.max(0, time - last)) / 16.7;
		last = time;
		const before = u;
		u += (target - u) * (calm ? 1 : 1 - Math.pow(0.68, dt));
		if (Math.abs(target - u) < 0.0004) u = target;
		speed += (Math.min(1, Math.abs(u - before) * 45) - speed) * 0.2;
		const t = warp.toTime(u);
		render(t);

		const wantDepth = landed ? 0 : 1;
		depth += (wantDepth - depth) * (calm ? 1 : 1 - Math.pow(landed ? 0.78 : 0.86, dt));
		if (Math.abs(wantDepth - depth) < 0.002) depth = wantDepth;
		past.style.borderRadius = `${(16 * depth) / size()}px`;
		halo.style.opacity = String(depth);
		glow.style.opacity = calm ? '0' : String(depth * Math.min(1, speed));
		for (const el of [halo, past, glow]) el.style.transform = depth === 0 ? '' : `translate(${left()}px, ${top()}px) scale(${size()})`;

		c.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
		c.clearRect(0, 0, innerWidth, innerHeight);
		drawSpace(u - before);
		const then = mouseAt(t);
		const mouse = then && onScreen(then);
		drawNight(mouse);
		if (then && mouse) {
			drawTrail(t, then);
			if (speed > 0.05) burst(mouse.x, mouse.y, u < before ? '190 160 255' : '255 200 90', 3, 3);
		}
		for (const click of clicks) {
			const age = (t - click.t) / 600;
			if (age < 0 || age > 1) continue;
			const at = onScreen(click);
			c.strokeStyle = `rgb(255 200 90 / ${1 - age})`;
			c.lineWidth = 4 * (1 - age) + 1;
			c.beginPath();
			c.arc(at.x, at.y, 8 + 46 * age, 0, 7);
			c.stroke();
		}
		if (mouse) drawCursor(mouse);

		const head = BAR.side + u * barWidth();
		drawBar(head, time);
		for (let i = motes.length - 1; i >= 0; i--) {
			const m = motes[i];
			m.x += m.vx * dt;
			m.y += m.vy * dt;
			m.life -= 0.028 * dt;
			if (m.life <= 0) {
				motes.splice(i, 1);
				continue;
			}
			c.fillStyle = `rgb(${m.hue} / ${m.life})`;
			c.beginPath();
			c.arc(m.x, m.y, 2.8 * m.life, 0, 7);
			c.fill();
		}

		const spark = sparkAt(u);
		if (spark && spark !== lastSpark && !closing) burst(head, innerHeight - BAR.bottom - BAR.height / 2, '255 120 110', 90, 9);
		if (spark !== lastSpark && !closing) hint(!!spark);
		lastSpark = spark;
		const step = rec.steps.findLast(s => s.t <= t);
		const label = spark ? spark.text : u === 1 ? '' : step ? describeStep(step) : '';
		if ($('step').textContent !== label) $('step').textContent = label;
		$('step').className = spark ? 'bad' : '';
		const ago = Math.round((rec.end - t) / 1000);
		$('when').textContent = u === 1 ? 'now' : `−${Math.floor(ago / 60)}:${String(ago % 60).padStart(2, '0')}`;
		place($('step'), head);
		place($('when'), head);
		if (!closing) pages.prepare(6);
		if (landed && depth === 0 && u === 1) return landed();
		requestAnimationFrame(draw);
	}

	function hint(onSpark = false) {
		const key = (name: string) => Object.assign(document.createElement('b'), { textContent: name });
		const go = stay ? 'Click' : 'Let go';
		$('hint').replaceChildren(
			...(onSpark
				? [key(go), ' to get the failing test of this bug']
				: [
						key(startX > innerWidth * 0.35 ? '← Move the mouse left' : 'Move the mouse right →'), ' to go back   ',
						...(sparks.length ? [key('← →'), ' next problem   '] : []),
						key(go), ' to return to now   ', key('Esc'), ' close',
					])
		);
	}

	async function release() {
		const spark = sparkAt(target);
		if (!spark) return close();
		leaving = closing = true;
		u = target;
		render(spark.t);
		const card = $('card');
		const cut = cutAt(rec, spark.t);
		const code = generateTest(cut, { mockApi: true });
		const title = document.createElement('b');
		title.textContent = `✘ ${spark.text}\n\n`;
		// The steps, and not the recorded responses before them
		card.replaceChildren(title, code.slice(Math.max(0, code.indexOf('\tawait page.goto'))).replace(/\}\);\s*$/, '').replace(/^\t/gm, '').trim());
		card.style.visibility = 'visible';
		const from = `translate(-50%, -50%) translate(${BAR.side + target * barWidth() - innerWidth / 2}px, ${innerHeight * 0.55 - BAR.bottom - BAR.height / 2}px)`;
		const flight = card.animate(
			[
				{ transform: `${from} scale(.02) rotate(-25deg)`, opacity: 0.4 },
				{ transform: 'translate(-50%, -50%) scale(1.04) rotate(1deg)', opacity: 1, offset: 0.7 },
				{ transform: 'translate(-50%, -50%)', opacity: 1 },
			],
			{ duration: calm ? 0 : 620, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'forwards' }
		);
		await flight.finished;
		await new Promise(done => setTimeout(done, 900));
		const answer = await chrome.runtime.sendMessage({ type: 'saveAt', at: spark.t }).catch(error => ({ ok: false, error: String(error) }));
		if (!answer?.ok) {
			card.textContent = answer?.error ?? 'Rewind could not save this.';
			await new Promise(done => setTimeout(done, 2500));
		}
		close();
	}

	/** Back to now, which is the page itself: it goes on where it was */
	function close() {
		// The drawing stopped for the test that flew out
		if (leaving) requestAnimationFrame(draw);
		leaving = false;
		closing = true;
		target = 1;
		$('hint').textContent = $('card').textContent = '';
		$('card').style.visibility = 'hidden';
		landed = () => say({ type: 'closed' });
		// A hidden tab draws nothing
		setTimeout(landed, 900);
	}

	const onMessage = (message: ToFrame) => {
		if (leaving || closing) return;
		switch (message.type) {
			case 'start':
				startX = mouseX = message.x;
				stay = message.stay;
				hint();
				break;
			case 'move':
				if (Math.abs(message.x - mouseX) < 2) return;
				mouseX = message.x;
				target = magnet(mouseToUnit(message.x, startX, innerWidth));
				break;
			case 'wheel':
				target = Math.min(1, Math.max(0, target + message.by / 6000));
				break;
			case 'jump': {
				const stops = [...sparks.map(s => warp.toUnit(s.t)), 1].sort((a, b) => a - b);
				const to = message.to < 0 ? stops.findLast(s => s < target - 1e-6) : stops.find(s => s > target + 1e-6);
				if (to !== undefined) target = to;
				break;
			}
			case 'release':
				void release();
				break;
			case 'cancel':
				close();
		}
	};

	resize();
	render(rec.end);
	// Not in a requestAnimationFrame: Chrome runs none in a frame that is not seen yet
	draw(performance.now());
	say({ type: 'ready' });
	return onMessage;
}

addEventListener(
	'message',
	async event => {
		const port = event.ports[0];
		if (!port) return;
		const early: ToFrame[] = [];
		port.onmessage = ({ data }) => void early.push(data);
		try {
			const rec = await loadRecording();
			if (!rec) throw new Error('Nothing recorded yet.');
			const onMessage = scrub(rec, port);
			early.forEach(onMessage);
			port.onmessage = ({ data }) => onMessage(data);
		} catch (error) {
			$('hint').textContent = `${error instanceof Error ? error.message : error} Use the page for a moment and try again.`;
			port.postMessage({ type: 'ready' } satisfies FromFrame);
			setTimeout(() => port.postMessage({ type: 'closed' } satisfies FromFrame), 2000);
		}
	},
	{ once: true }
);

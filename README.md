<img src="src/icons/128.png" width="64" alt="">

# Rewind

**Hold a key, and the page you are on runs backwards. Let go on the bug, and get a test that fails because of it.**

![A broken shop runs backwards: text untypes itself and the cart empties. On the red spark of the error, the failing test flies out](docs/time-scrub.gif)

Rewind is a Chrome extension that keeps the last two minutes of a tab.

- **Time Scrub:** hold <kbd>Alt</kbd>+<kbd>T</kbd> and move the mouse. Typed text untypes itself, closed things open again, and the mouse of then leaves a trail of light. Each error is a red spark on the timeline.
- **A Playwright test that fails because of the bug**, with the API responses of the recording in it, so it can run without your backend
- **A replay** of the page, with the steps, the console and the network requests beside it
- **A bug report** to paste in an issue, and the replay as **one HTML file** that opens in any browser

No account and no server: everything stays on your computer.

<details>
<summary>From a broken button to a failing test, without Time Scrub</summary>

![A coupon button breaks, Rewind saves the last two minutes and writes a test, which fails on the bug and passes on the fix](docs/demo.gif)

</details>

## Try it

You need Node 22.18 or later and Chrome 130 or later.

```sh
git clone https://github.com/Anikesh0001/rewind-extension
cd rewind-extension
npm install
npm run build
```

1. Open `chrome://extensions`, turn on **Developer mode**, choose **Load unpacked** and pick the `dist` folder.
2. Run `npm run demo` and open the Mug Shop at http://localhost:4173.
3. Click the Rewind icon and **Turn on for this site**, then reload the page.
4. Add a mug and apply the coupon `SUMMER`. Nothing happens: that is the bug.
5. Hold <kbd>Alt</kbd>+<kbd>T</kbd> and move the mouse left. Stop on the red spark and let go.

Or press <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>R</kbd> to save all of the two minutes.

The test fails with `Cannot read properties of null (reading 'amount')`. Start the shop with `FIXED=1 npm run demo` and the same test passes.

## Time Scrub

| | |
|---|---|
| Hold <kbd>Alt</kbd>+<kbd>T</kbd>, move the mouse | Go back and forward. Away from where you started is back |
| <kbd>←</kbd> <kbd>→</kbd> | To the next problem |
| Mouse wheel | Small steps |
| Let go on a red spark | The failing test of that problem, with the steps up to it |
| Let go anywhere else, or <kbd>Esc</kbd> | Back to now |

It also starts from the popup, and then it stays until you click.

It shows the past, and does not undo anything: the page itself, and your server, stay as they are. Pauses are squeezed, so a minute of nothing takes no room. With "reduce motion" on in your system, the effects are off.

## What the test looks like

```ts
test('Cannot read properties of null (reading \'amount\')', async ({ page }) => {
	const errors: string[] = [];
	page.on('pageerror', error => errors.push(error.message));
	// ... the recorded API responses
	await page.goto('http://localhost:4173/');
	await page.getByRole('button', { name: 'Add Tea bowl', exact: true }).click();
	await page.getByRole('textbox', { name: 'Coupon', exact: true }).fill('SUMMER');
	await page.getByRole('button', { name: 'Apply coupon', exact: true }).click();

	// Fails while the bug is there, passes when it is fixed.
	await page.waitForTimeout(1000);
	expect(errors).toEqual([]);
});
```

- After an uncaught error, the test expects no page errors.
- After a response with status 5xx, it expects none, and asks the real server for that request.
- When nothing failed, you get the steps and a place to write what should be on the page.

## Privacy

Rewind is off everywhere until you turn it on for a site, and asks Chrome for access to that site only. It does not run in incognito windows.

| | |
|---|---|
| Never stored | request headers, cookies and request bodies; values of password, card, one-time code and hidden fields |
| Redacted | tokens in addresses, also in the links of the page; and values in the page's HTML, JSON responses and console output whose name looks secret, such as `token`, `nonce` or `apiKey` |
| **Stored** | **everything else: the text of the page, what you type in other fields, and JSON responses, which can hold things you do not see, such as your email address** |

The [privacy policy](PRIVACY.md) says the same in full.

Redaction goes by names and patterns, so it can miss a secret. Look at a recording before you share it. Unsaved recordings go when the tab closes. The last 20 saved ones stay in the extension until you delete them or remove it.

## Limits

- What is inside an iframe is not recorded as steps. Drag and drop, file uploads, hovering and keys other than Enter are not either.
- The replay loads images from the site, so they can be missing later.
- A test can start in the middle of a visit, for example when you were signed in already. It says so in a comment, and you have to bring the page to that state.
- Time Scrub does not start while the keyboard is in an iframe of the page. It does not show canvas and video, and does not undo rules that a script changed in a style sheet.
- Only `fetch` and XHR responses with JSON are put in the test, up to 200 KB each.

## How it works

| Part | Job |
|---|---|
| [`page.ts`](src/page.ts) | Runs in the page. Listens to errors, the console, `fetch` and XHR |
| [`content.ts`](src/content.ts) | Records the DOM with [rrweb](https://github.com/rrweb-io/rrweb), and clicks and typing as steps. Removes secrets |
| [`background.ts`](src/background.ts) | Keeps the last minutes of each tab in IndexedDB |
| [`overlay.ts`](src/overlay.ts), [`scrub.ts`](src/scrub.ts) | Time Scrub: a frame of the extension over the page, which the page cannot look into |
| [`past.ts`](src/lib/past.ts) | Plays the recording once and keeps the opposite of each change, so that a step back takes a few milliseconds and not a new page |
| [`playwright.ts`](src/lib/playwright.ts) | Writes the test |
| [`viewer.ts`](src/viewer.ts) | Shows the replay, in the extension and in the exported file |

## Tests

```sh
npm run typecheck
npm test
npx playwright install chromium
npm run test:e2e
```

The end-to-end tests load the extension in Chromium, break the Mug Shop, and run the test that Rewind wrote: it has to fail on the broken shop and pass on the fixed one. Another makes random changes to a page and compares the past that Time Scrub shows with one built from nothing.

`npm run media` makes the GIFs above and the [store images](store) again, from the real extension. `npm run package` makes the ZIP for the Chrome Web Store.

## License

[MIT](LICENSE)

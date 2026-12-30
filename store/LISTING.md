# Chrome Web Store listing

What to put in each field of the [developer dashboard](https://chrome.google.com/webstore/devconsole). Labels there can differ a little.

## Package

`npm run package` makes `rewind-<version>.zip`. Every upload needs a higher `version` in `package.json`.

The name and the summary come from the manifest:

- **Name:** Rewind: bug to failing test
- **Summary:** Hold a key and the page runs backwards. Let go on a bug to get a Playwright test that fails because of it. All on your computer.

## Store listing

**Description**

```text
Hold a key, and the page you are on runs backwards. Let go on the bug, and get a Playwright test that fails because of it.

Rewind keeps the last two minutes of a tab on the sites you choose.

No need to remember what you clicked or to reproduce it. The bug already happened, and Rewind has it.

TIME SCRUB
Hold Alt+T and move the mouse. Typed text untypes itself, closed things open again, and your old mouse leaves a trail of light. Each error is a red spark on the timeline. Stop on one and let go: its failing test flies out. It shows the past and changes nothing on the page or the server.

WHAT YOU GET
• A Playwright test with your steps. It fails while the bug is there and passes when it is fixed. The recorded API responses are in it, so it can run without your backend.
• A replay of the page, with the steps, the console and the network requests beside it.
• A bug report to paste in an issue.
• The replay as one HTML file that opens in any browser.

HOW IT WORKS
1. Open your site, click Rewind and choose "Turn on for this site". Reload the page to record it from the start.
2. Use the site as usual.
3. When something breaks, hold Alt+T and go back to it. Or press Alt+Shift+R to save the last 2 minutes.
4. Copy the test, or share the replay.

PRIVATE
• Off on every site until you turn it on.
• No account, no server and no analytics. Recordings stay on your computer.
• Password, card and hidden fields are never stored, and known kinds of tokens are removed. Everything else on the page is kept, including what you type, so look at a recording before you share it.

GOOD TO KNOW
• The test checks for uncaught errors and failed requests (status 5xx). For other bugs you get the steps and a place to write what should be on the page.
• Steps inside iframes, drag and drop, and file uploads are not recorded as steps.

Rewind is open source: https://github.com/Anikesh0001/rewind-extension
```

| Field | Value |
|---|---|
| Category | Developer Tools |
| Language | English |
| Store icon | `src/icons/128.png` |
| Screenshots | the five in `store/screenshots`, in the order of their numbers |
| Small promo tile | `store/promo-small-440x280.png` |
| Marquee promo tile | `store/promo-marquee-1400x560.png` |
| Homepage URL | https://github.com/Anikesh0001/rewind-extension |
| Support URL | https://github.com/Anikesh0001/rewind-extension/issues |
| Mature content | No |

## Privacy

**Single purpose**

```text
Rewind records the last two minutes of a tab on sites the user turns it on for, so that the user can replay a bug and get an automated test that reproduces it.
```

**Why `scripting`**

```text
Rewind adds its recorder to the pages of a site after the user clicks "Turn on for this site", and removes it when the user turns the site off. The sites are chosen by the user while the extension runs, so the recorder cannot be a static content script in the manifest. All scripts are files in the package.
```

**Why `activeTab`**

```text
When the user opens the popup, Rewind reads the address of the current tab to show whether it is on for that site and to ask for access to that site only.
```

**Why host permissions**

```text
They are optional, and none is granted at installation. The user decides which site to record, for example their own app on any domain or localhost, so the list cannot be known in advance. When the user clicks "Turn on for this site", Rewind asks Chrome for that one host only. The access is given back when the user turns the site off. It is used to record the page, its console and its fetch/XHR responses for the replay and the test. Everything is stored locally.
```

**If you are asked about `web_accessible_resources`**

```text
scrub.html is the frame that shows the past of the page over the page. It is only opened by our content script on sites the user turned on. use_dynamic_url is on, so sites cannot use it to detect the extension.
```

**Remote code:** No, I am not using remote code.

**Data usage.** Data that only stays on the computer has to be declared too. Tick:

- **Website content**: the recorded page and its JSON responses
- **User activity**: clicks and typing
- **Web history**: the addresses and times of the recorded pages
- **Personally identifiable information**, **Personal communications**, **Financial and payment information**, **Health information**, **Location**: Rewind does not look for these, but a page the user records can show them

Leave **Authentication information** unticked only if you agree that removing passwords and known tokens is enough. Redaction can miss one, so ticking it is the careful choice.

Then read the three statements (no selling, no unrelated use, no use for credit decisions) and tick them. All three are true of Rewind.

**Privacy policy URL:** https://github.com/Anikesh0001/rewind-extension/blob/main/PRIVACY.md

## Distribution

Free, all regions. *Unlisted* is a good first step: anyone with the link can install it, and it can be made public later. The review is the same.

## Test instructions for the reviewer

```text
No account is needed. Rewind works on any http(s) site.
1. Open any website, click the Rewind icon, click "Turn on for this site", and allow access.
2. Reload the page and click a few things.
3. Click the Rewind icon and "Save the last 2 minutes". A new tab opens with the replay and the generated test.
4. Go back to the website, hold Alt+T and move the mouse left to see the page run backwards. Release to return.
To see it catch a bug, use the demo shop in the source code: clone https://github.com/Anikesh0001/rewind-extension, run "npm install" and "npm run demo", and open http://localhost:4173. Add a mug, type the coupon SUMMER and click "Apply coupon".
```

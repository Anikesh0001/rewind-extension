# Privacy policy of Rewind

Last changed: 30 December 2026

Rewind is a Chrome extension that keeps the last two minutes of a tab, so that you can replay a bug and get a test for it. **Recordings stay on your computer. The developer never receives them, and Rewind has no server, account, analytics or ads.**

## When it records

Rewind is off on every site until you open it and choose **Turn on for this site**. Chrome then asks you to allow access to that site. It records only sites you turned on, until you turn them off. It does not run in incognito windows.

## What it keeps

On a site you turned on:

- the page as it looks, with its text, and its address and title
- your clicks and what you type or choose in fields
- the errors and messages in the page's console
- the address, method, status and duration of the page's `fetch` and XHR requests, and the responses that are JSON

A page can show personal information, such as a name, a message or a payment. If it is on the page, it is in the recording. JSON responses can also hold things you do not see, such as the email address of your account.

## What it leaves out

- values of password, card, one-time code and hidden fields
- cookies, request headers and request bodies
- tokens it recognises in addresses, also in the links of the page, and values in the page's HTML, JSON responses and console messages whose name looks secret, such as `token` or `apiKey`

This goes by names and patterns, so it can miss a secret.

## What it is used for

Only to show you the past of the page and the replay, and to write the test and the bug report. Rewind does not sell or share it, or use it for anything else.

## Where it is, and for how long

Everything is in the extension's own storage in your browser.

- What you did not save is removed as new minutes come in, and when you close the tab or turn Rewind off for the site.
- What you saved stays until you delete it in the popup. Only the last 20 are kept.
- Removing the extension removes everything.

## When something leaves your computer

- **You share it.** A test, a bug report or an exported replay goes where you send it. Look at it first, as it can hold what was on the page.
- **A replay loads images, fonts and styles from the recorded site**, as the page itself did. That site can see those requests.

## Limited use

Rewind's use of the information it handles complies with the [Chrome Web Store User Data Policy](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq), including the Limited Use requirements.

## Changes and questions

Changes appear on this page, and its history is public. For questions, [open an issue](https://github.com/Anikesh0001/rewind-extension/issues). Do not put a recording with private information in it.

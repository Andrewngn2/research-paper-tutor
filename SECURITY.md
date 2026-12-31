# Security

## How HUGRPT is meant to run

HUGRPT is a single-user app for your own computer. It has **no sign-in**: anyone who can reach the server can read and change all of its data and spend your Gemini quota. It relies on staying local:

- `npm run dev` and `npm start` listen on `127.0.0.1` only.
- Requests whose `Host` is not a loopback name (`localhost`, `127.0.0.1`, `[::1]`, `*.localhost`) are refused with 421, which blocks DNS-rebinding pages.
- State-changing API requests from other websites (by `Sec-Fetch-Site` or `Origin`) are refused with 403.
- The Gemini key and database credentials stay on the server and are never sent to the browser.
- The built-in database runs inside the app and opens no port. The optional Docker database listens on `127.0.0.1:54329` only.

**Do not expose HUGRPT to a network or the internet.** Don't bind it to `0.0.0.0`, forward its port, or put it behind a public reverse proxy. `HUGRPT_ALLOWED_HOSTS` exists for unusual local setups (for example a hostname in `/etc/hosts`), not for public hosting.

## Reporting a vulnerability

Please report security problems privately through GitHub's **Report a vulnerability** button on the repository's Security tab (private vulnerability reporting), not in a public issue. Include steps to reproduce and what an attacker could do. You should get a reply within a week.

Things that are in scope even for a local app: a web page in the same browser being able to read or change HUGRPT data, the Gemini key or database credentials reaching the browser, path traversal in the data folder, and SQL injection.

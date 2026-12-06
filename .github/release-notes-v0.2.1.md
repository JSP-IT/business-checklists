Business Checklists 0.2.1 makes signing in through [JSP Business Suite](https://github.com/JSP-IT/jsp-business-suite) one click shorter.

## Highlights

- **Straight to single sign-on**: with single sign-on on and password sign-in off (`AUTH_LOCAL_LOGIN=false`), the sign-in page goes straight to the provider and back to the page the person wanted. A person already signed in to JSP Business Suite gets in without a click.
- **Signing out stays signed out**: after signing out, the sign-in page stays and says "You have signed out.", with the sign-in button.
- The sign-in page also stays, with its button, when the session has ended, and for a minute after it last went to the provider, so that a browser that does not keep the app's cookies cannot loop.

## Upgrading

Nothing to do. With password sign-in on (the default) or without single sign-on, the app works exactly as before.

See the [changelog](https://github.com/JSP-IT/business-checklists/blob/main/CHANGELOG.md) for details.

## Assets

- `business-checklists-v0.2.1.tar.gz` and `business-checklists-v0.2.1.zip`: built server and web client. Run `npm ci --omit=dev --workspace=server` and start `node dist/index.js` in the `server` directory (Node.js 24 or later).
- `SHA256SUMS`: checksums of the archives.
- Container image: `docker pull ghcr.io/jsp-it/business-checklists:0.2.1`.

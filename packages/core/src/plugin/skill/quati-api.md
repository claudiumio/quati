## [API](https://opencode.ai/docs/build/api)

Quati exposes an HTTP API from its server.

Use your built-in tools first (including `tools.quati.*` and other Code Mode
namespaces in `search(...)`). Only fall back to `fetch("quati:///api/...")`
for things they do not cover. It reaches this Quati server,
already signed in, and uses the session's directory. The `sessionID` global
holds the calling session's ID:

```js
const session = await (await fetch(`quati:///api/session/${sessionID}`)).json()
```

Read `skill://quati/api.md` for the available endpoints, then the file it
points to for the group you need.

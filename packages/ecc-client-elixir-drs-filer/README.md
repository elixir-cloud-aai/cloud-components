# @elixir-cloud/drs-filer

A web component for interacting with Elixir DRS Filer API.

## Installation

```bash
npm install @elixir-cloud/drs-filer
```

## Compatibility

This package targets the FOCA-based [DRS-Filer dev API](https://github.com/elixir-cloud-aai/drs-filer/blob/dev/docs/api.md)
for GA4GH DRS 1.5.0, starting with the first DRS-Filer release implementing
that API. Earlier releases that register objects at `POST /objects` are unsupported.

## Usage

Override `fetch` to request a current token from your app's OAuth client on every call.
Registration requires a signed-in user, listing requires an admin by default,
and replacement and deletion require an owner or admin. Keep tokens out of HTML.
Use a trusted HTTPS endpoint in production. For local development you can use
`http://localhost:8080/ga4gh/drs/v1`. If authentication is disabled, use
`RestDrsFilerProvider` directly. Call `super.fetch` to retain request deadlines.

```js
import "@elixir-cloud/drs-filer";
import { RestDrsFilerProvider } from "@elixir-cloud/drs-filer/providers";

// oauth is your application's signed-in OAuth client.
class AuthenticatedProvider extends RestDrsFilerProvider {
  async fetch(input, init = {}, timeout) {
    const headers = new Headers(
      init.headers ?? (input instanceof Request ? input.headers : undefined)
    );
    headers.set("Authorization", `Bearer ${await oauth.getAccessToken()}`);
    return super.fetch(input, { ...init, headers }, timeout);
  }
}

const provider = new AuthenticatedProvider(
  "https://drs.example.org/ga4gh/drs/v1"
);
const form = document.createElement(
  "ecc-client-elixir-drs-filer-object-create"
);
form.provider = provider;
document.body.append(form);
```

`createObject(metadata)` and `updateObject(id, metadata)` return the object ID
as a string. Updating replaces the complete metadata. Use `deleteObject(id)`
to remove an object.

If a registration response is lost, repeating `createObject` can create a
second object. For a caller-controlled ID, use `createObjectWithId(id, metadata)`
from the first attempt. It uses PUT and can replace an existing object, so
only reuse an ID whose metadata you intend to replace.

Listing uses an opaque page token in place of a numeric offset. The last
page omits `nextPageToken`.

```js
const first = await provider.getObjects(20);
if (first.nextPageToken) {
  const second = await provider.getObjects(20, first.nextPageToken);
  console.log(second.objects);
}
```

## Development

```bash
# Install dependencies
npm install

# Build the component
npm run build

# Run the demo
npm run dev

# Run tests
npm test
```

## License

Apache-2.0

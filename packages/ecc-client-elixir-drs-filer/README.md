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

Pass a bearer token from your application's login flow to the provider.
Registration requires a signed-in user, listing requires an admin by default,
and replacement and deletion require an owner or admin. Keep tokens out of HTML.

```js
import "@elixir-cloud/drs-filer";
import { RestDrsFilerProvider } from "@elixir-cloud/drs-filer/providers";

const provider = new RestDrsFilerProvider(
  "https://drs.example.org/ga4gh/drs/v1",
  accessToken
);
const form = document.createElement("ecc-client-elixir-drs-filer-object-create");
form.provider = provider;
document.body.append(form);
```

`createObject(metadata)` and `updateObject(id, metadata)` return the object ID
as a string. Updating replaces the complete metadata. Use `deleteObject(id)`
to remove an object.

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

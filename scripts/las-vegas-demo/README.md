# Las Vegas demo

This optional dataset was created to demonstrate OSMLS supplying listing data
and photos through its data exchange feeds to an external real estate website.
It gives contributors and evaluators realistic synthetic content for
demonstrating that integration: thirteen fictional homes in two cities, ten for
sale and three recently sold, with photo galleries and map pins. It also
supports trying search, the map and comparables inside OSMLS. The Washington
data from `pnpm db:seed` stays the default, and has no photos.

This dataset was created for
[Fairbourne Realty](https://fairbourne-site-production.up.railway.app), a
fictional real estate demonstration website that displays listings, photos and
map locations supplied by OSMLS through the integration.

```bash
pnpm db:seed:las-vegas
```

This never touches the database in `DATABASE_URL`. It creates and migrates a
database of its own on the same server, always named `osmls_lasvegas`, and stores
its photos in `./data/las-vegas-media`. To look at it, start OSMLS with
`DATABASE_URL` and `MEDIA_DIR` pointing at those.

Running it again adds nothing once the whole demo is there. If a run was
interrupted, it says what is missing and stops; `pnpm db:seed:las-vegas --reset`
deletes that database and its photos and loads the demo again.

## What is in it

Everything is invented: the brokerage, the people, the communities of Emberline
Ridge (Las Vegas) and Halden Mesa (Henderson) and their addresses.

- **The demo pins are illustrative.** No building was visible at any marked
  location in the September 2025 imagery reviewed. A site that shows the pins
  should say the locations are illustrative.

  All 13 were checked on 2026-11-29 against Esri World Imagery (Vivid Premium,
  0.34 m): the ten Emberline Ridge pins on imagery dated 2025-09-14 and the three
  Halden Mesa pins on imagery dated 2025-09-12. Each sits on bare slope at the
  edge of the Las Vegas Valley; the only marks nearby are washes and dirt tracks.
  Check a pin against current imagery before adding it or before showing these
  on a public map, since land gets built on. Who owns the land was not looked
  into.
- **Photos are AI-generated images of fictional properties**, made with an AI
  image model for this demo. They are not photographs, and none shows a real
  home. They are in `photos/`, one folder for each listing, and are added in
  file-name order, so the first is the cover. Each is 1600 pixels wide; the 39
  together are about 8 MB. They are part of this repository and under its
  license.

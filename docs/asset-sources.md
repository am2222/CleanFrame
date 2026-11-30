# Asset sources

Reviewed on 20 October 2026. Each of the fifteen linked Unsplash photo pages displayed the listed author and “Free to use under the Unsplash License”. The bundled wallpapers, thumbnails and material fields derive from these photos. Keep these credits with redistributions and follow the [Unsplash License](https://unsplash.com/license).

| Wallpaper | Photographer | Source |
| --- | --- | --- |
| Misty coast | Ganapathy Kumar | [Photo page](https://unsplash.com/photos/n4VMQZIkgDg) |
| Quiet cove | Joshua Wordel | [Photo page](https://unsplash.com/photos/1L_5PT7EKzU) |
| Forest mist | Dejan Zakic | [Photo page](https://unsplash.com/photos/rr2EF3J5F2Y) |
| Mountain valley | Aniket Deole | [Photo page](https://unsplash.com/photos/M6XC789HLe8) |
| Desert stars | Mohammad Alizade | [Photo page](https://unsplash.com/photos/4wzRuAb-KWs) |
| Blue peaks | John Rodenn Castillo | [Photo page](https://unsplash.com/photos/rQqWOHZ96OM) |
| Bridge at dusk | Justin Wolff | [Photo page](https://unsplash.com/photos/pbp_Ww2cewA) |
| Sunlit ridges | Cristina Gottardi | [Photo page](https://unsplash.com/photos/wndpWTiDuT0) |
| Golden hour | Karthik Sreenivas | [Photo page](https://unsplash.com/photos/tmtkhWbgMu8) |
| Sunlit summits | Rudra Gupta | [Photo page](https://unsplash.com/photos/PuTSzJJ-qyU) |
| Gold Coast dusk | City of Gold Coast | [Photo page](https://unsplash.com/photos/YiaGblobOGI) |
| Sydney Harbour | Caleb | [Photo page](https://unsplash.com/photos/JmuyB_LibRo) |
| Amber hills | Chris Barbalis | [Photo page](https://unsplash.com/photos/vazZtmYFgFY) |
| Mint wave | MagicPattern | [Photo page](https://unsplash.com/photos/87PP9Zd7MNo) |
| Alpine glow | Cristina Gottardi | [Photo page](https://unsplash.com/photos/CSpjU6hYo_0) |

The background preparation and material rendering steps are described in [asset generation](assets.md). Full-size original photos and research studies are outside the public source.

## Ambient photos

The **Ambient photos** background rotates across a pool of photos, filterable by **Library** (Settings → Background → Library: All / Scenery / Space):

- **Scenery** — Google-hosted photos catalogued by [dconnolly/chromecast-backgrounds](https://github.com/dconnolly/chromecast-backgrounds) (the images Chromecast itself displayed, each credited to its photographer).
- **Space** — public-domain imagery from [NASA's images API](https://images.nasa.gov/), filtered to wide, high-resolution shots.

CleanFrame **hotlinks** every URL at display time — exactly as it streams Apple's aerial clips — and never re-hosts or redistributes them. `scripts/fetch-ambient.py` snapshots both sources, keeps only URLs that still resolve (and, for NASA, wide/large JPEGs over https), tags each with its library, and writes `app/assets/ambient/catalog.js`; a photo that goes away after the snapshot is skipped at runtime and falls back to a bundled wallpaper. Ambient photos render flat (no pre-rendered glass) under a fixed readability wash with forced light ink, so no per-photo colour analysis is needed. Re-run the script to refresh the pool.

## Fonts and icons

Public fonts are Manrope, Geist and Newsreader under SIL OFL 1.1. Their licence texts are beside the assets; Geist and Newsreader source URLs and hashes are in `app/assets/fonts/SOURCES.json`.

Icon sources, exact revisions and adaptation notes are in `app/assets/icons/SOURCES.json` and `ADDITIONAL-SOURCES.json`. ABC and SBS use the MIT Custom Brand Icons source at revision `a53cabf49bf439023a8f33585af30d783bffe51b`; ABC is recoloured from `abc-australia.svg`, and SBS is the extracted feather contour from `sbs-chill.svg`. The Disney+ icon also uses that project under MIT. Other service icons use Simple Icons under CC0. Utility outlines are original CleanFrame drawings. See [third-party notices](../THIRD_PARTY_NOTICES.md) for the retained licence texts and trademark scope.

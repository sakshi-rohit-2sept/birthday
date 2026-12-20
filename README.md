# Birthday drone show

A local, single-canvas birthday show for Sakshi. Drones form a globe, then a portrait based on individual light dots from the supplied reference image. Fireworks and a synthesized “Happy Birthday” melody accompany the loop.

## Run

Live site: [Open the birthday show](https://dev-rohit-007.github.io/project-birthday/).

GitHub Pages publishes the `main` branch from the repository root. To change the live text, edit `content.json` in GitHub and commit it; Pages will publish the update. Upload photos to the matching folders and set their filenames in `content.json`.

On a Mac, double-click **`Open Birthday Show.command`**. It opens the site in your browser. Keep its Terminal window open while viewing the page.

The original drone show works by opening `index.html` directly, but browsers block that file from reading `content.json` when opened as `file://`. The launcher fixes this without changing the editable JSON. Alternatively, run a local server yourself from this folder:

```sh
python3 -m http.server 8765
```

Then open `http://localhost:8765`. No install or build is required. The embedded photo and portrait dots are in `photo.js`; nothing is uploaded by the page.

The page tries to start music on load. Use the sound button at the top right of the show to mute it, or to start it if your browser blocks autoplay.

## Controls

- Click or tap the sky to jump to the portrait.
- Drag and drop another photo to make a new drone portrait.
- Keyboard: `U` choose photo, `N` change name, `R` replay, `S` save a still image.
- Below the show, select a section from the left to view its content on the right. On a narrow screen, the section list becomes a horizontal tab bar above the content.

`make-photo.py` regenerates `photo.js` from a local image when one is available. The reference dot map is retained only if the generated photo is unchanged.

## Add your own memories

Edit **only `content.json`** to change the new section headings, notes, letter paragraphs, calendar events, song details, photo captions, and final wish. Keep the JSON punctuation valid (commas between entries, double quotes around text).

- Keep pictures beside `index.html`, then use each picture's filename in `content.json`. The collection uses `photos[].src`, the scratch reveal uses `image`, and calendar day entries use `image`.
- In the `calendar` section of `content.json`, add one object per day to `days`: a `date` in `YYYY-MM-DD` format, an `events` array of text entries, and an optional `image` filename and `imageCaption`. The first date is `2026-09-02`; days before it are unavailable. Hover, focus, or tap a day to see its events. The today marker, local clock, and time since the first date update automatically.
- The calendar's full-panel background uses `monthPhotos` in `content.json`. Its first entry is September 2026, then one photo is used per month; the list repeats after the last photo. It currently uses `sakshi_9.PNG` for September and `sakshi_14.png` for December.
- Replace each song's `youtubeUrl` with a full `https://www.youtube.com/...` or `https://youtu.be/...` link. Songs with an empty URL remain placeholders.

The drone animation and birthday melody remain the same. Browser autoplay rules may still require a tap on the sound button to start music.

# Cinema Engine

A local AI film-planning studio for building a film from short, ordered video clips.

## Start the studio

1. Install Node.js 22.5 or newer and FFmpeg, then make sure `ffmpeg` is available in your terminal PATH.
2. Run `npm install`.
3. Optional: copy `.env.example` to `.env` and add your own Gemini API key. You can also enter a key from the Settings screen; that value stays in the local server's memory until it restarts.
4. Run `npm run dev` and open `http://127.0.0.1:5173`.

## Film workflow

1. Create a film and choose a runtime up to 60 minutes.
2. Add character identity images and optional image/video references.
3. Ask the Director to create a short plan. Longer stories are outlined first, then planned in one-minute chapters.
4. Review the shots and add them to the queue. The queue runs one generation at a time, with 480p output and a maximum of six seconds per clip.
5. The previous clip's final frame is uploaded as the next clip's opening reference. If a clip or hand-off fails, the queue pauses rather than silently continuing without continuity.
6. When every planned clip is ready, use Film & Export to download and assemble the ordered clips into one MP4 with FFmpeg.

## Local data and credentials

The interface binds to loopback and accepts requests only from its local development origin. Uploaded assets, the SQLite database, generated clips, and film exports remain in the project folders. Session cookies and bearer tokens entered in Settings are kept in server memory and cleared when the server restarts. A Gemini key may instead be supplied through the untracked `.env` file. Do not commit or share credentials, private session data, or uploaded personal media.

The video-provider adapter depends on the provider's current service behavior. It may change or stop working; use the provider only in ways permitted by its current terms and supported access paths. Generated clips are short separate generations: shared-frame references can improve continuity, but cannot guarantee a seamless or truly uncut film.

## Build

Run `npm run build` to create the production client in `dist/`. The `npm run start` server serves that built client and its local API.
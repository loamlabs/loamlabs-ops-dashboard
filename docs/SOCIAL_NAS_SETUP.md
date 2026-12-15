# Social job on the NAS: setup

The Social job is one small container on the NAS. It is the clock of the dashboard's Social tab and it prepares your pictures and videos.

## What it does
It is quiet. Once a minute it asks the dashboard "anything new?", which does not touch the database; while somebody has the Social tab in front it asks every 12 seconds. It remembers the posting times and acts on them by the NAS clock. Every 5 minutes without news it takes one look at the posts. When there is something to do, it:
1. Tells the dashboard to publish the posts that are due (at their time, and once an hour in any case).
2. Sends the dashboard the list of files in your **Social** folder, with a small preview of each new file (this is what "Select from folder" shows).
3. When you picked a file for a post and saved the post: moves the original into **Social\Used**, makes the post-ready copy (JPEG at most 1440 wide and under 8 MB; MP4 in Instagram's format and under 50 MB) and uploads the copy.
4. When a post is deleted, or the file is taken out of it: moves the original back from Used to Social.

It never deletes or changes a file in the Social folder. It only moves files between Social and Used, and only files it moved to Used itself are ever moved back. If the dashboard cannot be reached, nothing is moved.

If the NAS or this job is off for more than 60 minutes past a post's time, that post becomes **Missed** and you get an email. It is not sent late.

## Before you start
- The pull requests of the Social tab are merged and `SOCIAL_TABLES.sql` has been run in Supabase.
- You know the dashboard's clock secret: it is the value of `CRON_SECRET` in Vercel (Project, Settings, Environment Variables). You type it into the NAS only.

## Steps (UGOS, Docker app)
1. In **Files** on the NAS, make sure your Social folder exists (create it if not). The job does not create it. Then open the shared folder **docker** and create `social`, and inside it `data`, so you have `docker/social/data` (next to `docker/alpina`).
2. Docker app, **Project**, **Create**. Name it `social`. Paste the whole content of `docker/social/docker-compose.yml`.
3. Change three things in the pasted text:
   - the line `- /volume1/Photos/Social:/social`: replace the left side with the real path of your Social folder on the NAS (in **Files**, right-click the folder, **Properties** shows it). If the path has spaces, put the whole line after the dash in double quotes, like `- "/volume3/My Share/Social Photos:/social"`. Quotes around the left side only do not work;
   - the line `- /volume1/docker/social/data:/data`: if your docker shared folder is on another volume, change `volume1` to match (it is the same volume as in your `alpina-stock` project);
   - `SOCIAL_SECRET: "TYPE_HERE"`: type the clock secret between the quotes.
4. Start the project. The first start takes a few minutes (it downloads the video tool).
5. Read the job's answer: Docker app, **Container**, **social-job**, **Log** tab. (The same line is in `docker/social/data/status.txt`, but the NAS Files app only offers to download text files.) A healthy line looks like: `clock: posted 0, failed 0, missed 0; files 12, previews 12, prepared 0, ...`. After the first line, a new line appears only when something happened.
6. In the dashboard, Social tab: the yellow bar says "The NAS job is running". Open a post, press **Select from folder**: your files show with previews.

## Test with one sample file
1. Put a throwaway JPEG into the Social folder. Within a minute or two it shows in "Select from folder".
2. Make a Draft post with it and save. Within a minute or two the file is in `Social\Used`, and the post screen shows "Post-ready copy made" with its size.
3. Delete the draft. Within a minute or two the file is back in the Social folder.

## What the files in `docker/social/data` are
| File | What |
|---|---|
| `status.txt` | the last round, in one line, with the time |
| `job.log` | the history (quiet minutes are not repeated) |
| `moved.json` | which files the job moved to Used (only these can be moved back) |
| `thumbs.json` | which previews exist |
| `work` | temporary post-ready copies; empty when idle |
| `code_version.txt` | which code the job runs |

## When something is wrong
| `status.txt` or the log says | What to do |
|---|---|
| `STOP: SOCIAL_SECRET is not typed in yet` | type the clock secret in the project and restart it |
| `STOP: the Social folder is not connected` | fix the left side of the `/social` volume line |
| `clock: FAILED: Unauthorized` | the secret is not the same as `CRON_SECRET` in Vercel |
| `video tool MISSING` | the NAS could not download ffmpeg; check its internet connection and restart the project. Photos still work |
| the line says `files 0` but the Social folder has pictures | the left side of the `/social` line is not your Social folder (a typing slip makes Docker create a new empty folder with that name). Correct the line, restart, and delete the empty folder |
| a file name with `cannot go back` or `already in Used` | two files have the same name in Social and Used; rename one |

To update the job after a new pull request is merged: stop and start the project.

The dashboard warns that the job may be stopped after 15 minutes without a sign of it. In the Log tab, `signal: working` is the normal line. `signal: NOT working` means the dashboard's quick memory is not answering: the job then asks the database every minute, as it did before, and posts still go out on time.

## The photo editor and the NAS job
- A photo can be edited in the post screen (**Edit photo**): crop, turn, light, colour, detail and looks. Only the settings are stored with the post. The file in the Social folder is never changed.
- For a picture from the Social folder the job does two things. It makes a smaller **editing copy** (about 2600 px) the first time the picture is picked or opened in the editor, which takes up to a minute. And it makes the **post-ready copy from the original** with the saved settings, using the same picture code as the preview in the browser (`lib/social-edit.js`), so the preview and the posted picture match.
- A picture added from the PC is finished in the browser instead: the post-ready picture is made from the uploaded original and stored next to it.
- A post never goes out with an unedited or older picture: it waits for the copy made with the present settings, and becomes Missed if that copy is not there in time.
- The job must be the version that knows the editor (its log line says `editing copies`). **After the photo editor pull request is merged, stop and start the project once.** Until then an edited photo from the folder stays waiting, and the post screen says so.

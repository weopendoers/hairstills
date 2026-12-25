# Take or import photos

Open **Capture** to start a check-in or resume the current draft. The heading shows the active angle. A dot marks each angle with a photo. One photo is enough. Check the date beside **Save check-in** and select it to edit the date, especially for older photos. Use separate check-ins for different dates.

## Camera

1. Select an angle and choose **Use camera**. The app requests video from the rear camera where available. It does not request audio. If the browser denies access, choose photos from your library.
2. Use **Framing** to switch between an outline, a grid and no guides. Open the angle guide below the shutter for positioning help. If a matching photo is available, use **Reference photo** and **Overlay opacity** to align the shot. Zero hides the reference. The guides and reference stay out of the saved JPEG.
3. **Take photo** works immediately by default. For a hands-free shot, set **Timer** to 3, 5 or 10 seconds and press the shutter. Use **Cancel timer** or Escape to stop. Switching angles, leaving Capture, closing the camera or hiding the app cancels the countdown. Timer and framing choices last only while this Capture view stays open.
4. After the draft write succeeds, the camera moves to the next empty angle. Use **Retake** with the previous angle name to return without reopening the camera. Choose **Review** to see the photo or **Undo** to reverse the last photo change. When working on a single requested angle, Capture stays on that angle.

## Library

Select an empty angle and choose **Choose photos**. A single photo goes directly to the selected angle. When at least two angles are empty you can select up to 16 files together.

- For multiple files, review the thumbnails and choose a different empty angle for each photo to keep. All start on **Skip**. Check the date shown in the review. **Cancel** or Escape abandons the selection without changing the draft.
- Unreadable files are skipped. A duplicate warning means the prepared JPEG matches another prepared photo in this batch or the current check-in byte for byte. Different sizes, encodings or edits may go undetected. You can keep both copies if you intend to use them for different angles.
- **Add to draft** writes the selected photos together. If saving fails, use **Retry draft save** before leaving. **Undo import** reverses the group until the next photo change or departure from Capture.
- To replace a photo, select its angle and use **Replace from library** or **Retake with camera**. Check the notices about observations and reports before saving changes.

## Storage and review

The sample journal uses fictional photos in memory. It never opens the library or requests a camera. In a personal journal the app prepares photos locally, respecting the source orientation and the quality preset under **Capture settings**. Each stored JPEG is limited to 4 MiB. The review uses temporary thumbnails. Only confirmed batch photos enter the draft. Keep original files separately if you need them.

A saved draft on this device does not confirm a backup or sync. Capture works without an account or an AI request. Existing journal settings govern sync. Returning from a targeted capture to AI restores the selection without sending a request.

## Verification

Run `node --test test/capture*.test.mjs` with Node 24.13 or later on the 24 line. For visual checks, try the sample camera at 390 × 844 and desktop widths. Check the first-screen actions, sticky date and save controls, keyboard focus, long angle names, the running timer, a retake and a one-photo save. In short landscape windows the save row follows the form to leave room for the preview. Test library assignment and camera permissions separately with fictional files in an isolated personal journal.

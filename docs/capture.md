# Take or import photos

Open **Capture** to start a check-in or resume the current draft, which opens on an angle that has a photo. A new check-in opens on an angle that your last check-in has. The selected angle is highlighted. Tap an angle to switch directly. Every built-in angle shows a photo of a woman and one of a man, each labeled **Example**, on the page and under **Guide** in the camera. A custom angle has no example. These fictional pictures are separate from your photos. One photo is enough. **Date** sits above the photo and covers every photo in the check-in. It starts at today, so change it for older photos. Open **Add length or notes** to record hair condition, hair length in centimeters, notes and events. **Discard draft** sits beside that row once there is something to discard. For a saved check-in, **Discard changes** appears after the first change. A future date or a length over 200 cm shows a reminder and can still be saved. A check-in needs a photo. Until you add one, the page says so beside **Save check-in** and keeps your details in the draft.

## One check-in per day by default

If the date already has a check-in without these angles, **Add to this day’s check-in** is selected beside the date (or **Add to Check-in 2** when the day has several) and the save button reads **Add to today’s check-in** (or names the date). Clear it to keep a separate check-in, for example before and after washing. If an angle is already saved for that day, the new photo saves separately. Capture never replaces a saved photo this way. Use **Edit** in Journal for that.

Notes are joined, with the earlier notes first, and events are kept from both. If hair condition, length or another reading differs, choose which to keep before saving. Changing the date of a saved check-in follows the same rule and moves its photos, earlier versions and baseline to the other check-in. Reviews of the moved photos are removed after a warning, as with any date change. Days that already have two check-ins stay as they are. Notes that would pass 2,000 characters and photos linked to Drive copies stay separate.

Joined photos get new photo IDs because storage ties each ID to one check-in. The choice to keep a check-in separate is not stored in the draft. Check it again after resuming.

**Move to…** beside **Delete photo** puts a photo under another empty angle, also while editing a saved check-in. Readings and reviews belong to the old angle, so saving removes them after a warning. Photos linked to a Drive copy cannot be moved.

## Choose what to photograph

Open **Choose angles** next to the title and select the areas you want to follow. Each angle has a short description, such as **Front · Hairline** or **Crown · Swirl at the back**. New journals start with Front and Top, the two that are easiest to take alone. Tick Crown, Back or any other area to add it. Journals from before 1.0.0 keep the angles they had. Every change takes effect at once, stays for later check-ins and never starts a draft. Choose **Continue to photos** when you are done. At least one angle stays selected. If you clear an angle that already has a photo in this check-in, the photo stays until you delete it.

**Add your own angle or change the order** creates and renames custom angles and moves the selected ones. An angle you clear and select again before leaving Capture returns to its place. Clearing a custom angle keeps its name and photos. Select it again at any time. **Photo quality** in the same panel applies to new photos.

After **Save check-in**, Journal places the confirmation beside the saved date. A backdated entry opens on its own if a newer entry exists. Choose **Clear filters** to see all dates. The confirmation applies to this browser. Check sync separately before changing devices.

## Example photos

[angle-photos.mjs](../src/angle-photos.mjs) names two files for each built-in angle, `<angle>-woman.jpg` and `<angle>-man.jpg` in `src/angle-photos/`. To change one, replace its file. Use 640 × 480 pixels (4:3), about 50 KB, without camera or location data, because every device stores them for offline use. The build stops if a named file is missing.

## Camera

1. Select an angle and choose **Take photo**. The viewfinder fills the app window. Hair Stills requests video only and prefers the rear camera on first use. If permission is denied, allow camera access in your browser settings or choose photos from your library.
2. Use **Flip** to change cameras. The browser remembers the last working direction when storage is available. Front camera video and its reference are mirrored for framing. The saved JPEG keeps the camera’s original orientation. If another camera is unavailable, Hair Stills tries to reopen the previous one. Closing or hiding the viewfinder releases the camera.
3. Use **Guide** for placement. **Framing** offers an outline, a grid or no lines. **Overlay** appears when a matching reference exists. Opening the camera or switching angles starts with a clear preview, including on retakes. To line up a shot, choose a reference and raise **Overlay opacity** from zero. Return it to zero to hide the reference. Guides and references stay out of the saved JPEG.
4. Tap the round shutter for an immediate shot. For hands-free capture, set **Timer** to 3, 5 or 10 seconds first. Tap the stop square or press Escape to cancel. Switching angles or cameras, closing the viewfinder and hiding the app also cancel the timer. If the preview pauses, the countdown stops. Wait for live video and tap the shutter again, or choose **Library**. Timer and framing choices last while Capture stays open.
5. Check the photo. It fills the camera view exactly as it is stored, never mirrored or cropped. Pinch, double-tap or use **+** to look closer. A note appears if the photo looks dark, bright, soft or small. **Next** names the angle that follows. **Use photo** goes on to that angle, or back to the check-in after the last one. **Retake** removes the photo and brings back any earlier one, with the camera ready.
6. A dot marks each photographed angle. Tap a marked angle to retake it or to delete that photo, for example with **Delete Front**. Tap another angle or **Skip** to keep shooting. **Library** switches to import.
7. Choose **Done** to review the photos or finish all angles to return automatically. Tap a checked angle to review or replace its photo, or choose **Delete photo** to remove it from the draft. Empty angles stay available for another photo. Check the date, then choose **Save check-in** or open **Add length or notes** and choose **Save & review with AI**. AI review still requires a separate confirmation before sending anything.

A photo is in the draft from the moment you take it, before you answer. Closing the camera, **Done**, Back, locking, an incoming call or another app during the check therefore keeps it. If it replaced an earlier photo of the same draft, both stay: the new one in the angle and the earlier one among the check-in’s earlier photos, until **Use photo** or **Undo** settles it. A saved check-in always keeps its own photo as an earlier version. The check never answers itself, also after a timer. The camera stays on for 30 seconds so that **Retake** is immediate. Then it turns off, and the next shot opens it again.

**Undo** names the angle when the change is out of view. Use it to restore a deleted photo before changing another photo or leaving Capture. Deleting the last photo leaves an empty draft. You can take another photo or discard the draft. A saved check-in needs at least one photo.

When editing a saved check-in, review warnings about photos, observations and reports before choosing **Save changes**. If a saved angle is missing and **Undo** cannot bring back the original, choose its restore button, such as **Restore saved Top**. This also restores that photo’s readings and keeps your other edits, even after resuming the draft. Saving the deletion ends this recovery option. To delete a whole saved check-in, use **Delete** in Journal.

## Library

Select an empty angle and choose **Choose photos**. A single photo opens in the selected angle for review. Save it immediately or tap another angle to add a photo. While it is being prepared, choose **Cancel import** or press Escape to keep the current photo and any observations. Once the photo enters the draft, use **Undo** to reverse a replacement or **Delete photo** to remove a new photo.

When at least two angles are empty you can select up to 16 files together. The angles you follow are listed first, then all others.

- Choose a different empty angle or **Skip** for every readable photo. An assigned angle becomes unavailable for the other photos. To free it, change the first selection to **Skip** or another angle. Check the counts below the thumbnails. Unreadable files have numbered notices. You can continue with the others or use **Cancel** or Escape to leave the draft unchanged.
- **Identical file** means the selected files have the same bytes, even if renamed. **Matching JPEG** means the prepared image matches another prepared photo in this batch or the current check-in. Edits and different encodings may go undetected. If a comparison fails, the review shows a warning. You can keep both copies by assigning different angles.
- Check or edit **Check-in date**, then confirm the date for the whole check-in, including any existing photos. Changing the date or assignments clears confirmation. Use separate check-ins for different dates. Changing the date on a saved check-in can remove linked reports when you save changes.
- **Add to draft** writes the date and selected photos together. If saving fails, use **Retry draft save** before leaving. **Undo import** removes the group and restores the previous date unless you edited the date afterward. Undo is available until the next photo change or departure from Capture.
- To replace a photo, select its angle and use **Replace from library** or **Retake with camera**. Check the notices about observations and reports before saving changes.

## Storage and review

Capture saves valid details as you edit. If a date is incomplete or a length is invalid, the draft keeps the last valid value. Correct the highlighted field before leaving Capture, or clear the optional length. Locking keeps the last valid draft and drops incomplete field values. **Discard changes** cancels the whole edit.

The sample journal uses fictional photos in memory. It has one picture per angle, so **Add sample photo** disappears once that angle is filled. It never opens the library or requests a camera. In a personal journal the app prepares photos locally, respecting the source orientation and the **Photo quality** choice under **Choose angles**. Each stored JPEG is limited to 4 MiB. The review uses temporary thumbnails. Only confirmed batch photos enter the draft. Keep original files separately if you need them.

If another tab changes the journal before a draft is saved, Capture stays open so you can copy unsaved notes. Lock and reopen to load the current version. Photos that did not finish saving need to be added again.

If storage is full, keep Capture open and free up space without clearing this site’s data. Choose **Retry draft save** if offered, then save the check-in. A saved draft on this device does not confirm a backup or sync. Capture works without an account or an AI request. Existing journal settings govern sync. Returning from a targeted capture to AI restores the selection without sending a request.

## Verification

Run `node --test test/capture*.test.mjs` with Node 24.13 or later on the 24 line. For visual checks, try the sample camera at 390 × 844 and desktop widths. Check the first-screen actions, the date, **Delete photo** and **Discard draft** above the save bar, sticky save action, keyboard focus, long angle names, the running timer, a retake and a one-photo save. In short landscape windows the save row follows the form to leave room for the preview. Test library assignment and camera permissions separately with fictional files in an isolated personal journal.

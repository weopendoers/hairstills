# Add from a backup

In an unlocked journal, choose **Add from a backup** and select an encrypted Hair Stills file. Use a copy of this journal made with its current password. Verification works offline. The [vault](../src/vault.mjs) checks the journal identity and authenticates the manifest and every photo before showing any records.

1. Check the counts and expand any skipped items. Open **Photos and notes** to distinguish check-ins on the same date. Match the photo numbers in this preview to the ones in a review. Each retake has its own number, date and hair condition. A photo marked **Preview** keeps the smaller image stored in the backup. If an image cannot be displayed, check another copy before adding it.
2. Select each check-in you want to bring back. This includes its saved photos, earlier photos, notes, events and observations. Select reviews separately. For more than two photos, the choice shows a count. Expand **Read review** to check the ordered photo list and see the saved text and any individual findings, including uncertainty and reasons a photo could not be assessed. When a review needs missing check-ins, select the numbered check-ins first.
3. Choose **Add** with the displayed item count to save everything selected in one local write. **Cancel** discards the preview. A local save can trigger [encrypted journal sync](drive.md) if enabled. Check sync status separately.

**An older copy can bring back items you deleted.** The HAIRST1 file is a snapshot. A missing record could be new to this device or intentionally deleted. Nothing starts selected. Choosing a file alone never restores anything. Existing settings, custom angle definitions, pinned baseline, draft and saved records stay intact. The file remains unchanged.

## When an item is skipped

- Identical saved items count as already here. Check-ins with matching IDs must match metadata and photo bytes, including earlier photos. A different version stays in the file. The import keeps the current version.
- The app skips additions that would reuse a draft check-in ID, collide with a saved or draft photo or its Drive identity, or require a missing or renamed custom angle. A conflicting check-in blocks dependent reviews even if the review text and photo IDs match.
- An unselected check-in can be added later. Repeating an import after a successful save offers only remaining eligible records. A later deletion makes that item eligible again, with fresh selection required.
- To recover a backup draft, examine a conflicting version or open a different journal, restore the complete file in a separate empty browser profile with its original password. Keep both copies until you have checked the result.

If verification fails, try another complete .enc file. For a file made before a password change, use the original password in a separate empty browser profile. If the journal changes during review, reopen it and choose the file again. A failed local write keeps the selection available for retry while the journal revision stays current. Large files require enough memory to open the full backup and enough browser storage for the selected additions.

## Check measurements outside the app

**Photos and notes** shows saved grid and ruler measurements alongside their ratings. In a [readable JSON or CSV export](settings.md#readable-files), a manual photo observation can include one current photo ID in `photoIds`. Match it to the `photoId` on a `photo` row. Whole check-in readings, self-reports and entries without a matching supported angle have no photo link. Leave missing measurements blank. A grid with zero selected points has a measured value of 0%.

## Integration and checks

Import `mountBackupImport` from [backup-import.mjs](../src/backup-import.mjs). Call `const cleanup = mountBackupImport(root, ctx)` in an empty Backups settings container. It appends one section with an h2 and uses the existing global styles. Call `cleanup()` when leaving. Aborting `ctx.signal` also clears the panel and releases image URLs. The sample and contexts without a backup reader show no picker.

Pass the unlocked `ctx.vault` with `readBackup(file)` and `revision`, the stable immutable snapshot from `ctx.get()`, `ctx.assertCurrent()`, serialized `ctx.update(mutator)`, `ctx.notify(message)`, `ctx.signal` and `ctx.demo`. Provide `ctx.go` to reopen Settings at the Backups section after a successful save. This refreshes the counts and the snapshot used for the next download. The [selection logic](../src/backup-import-plan.mjs) binds confirmation to the verified records and local revision. It checks freshness again inside the writer. The vault owns the final cross-tab revision check and atomic commit. Cancel ignores late verification results. A save already handed to the vault follows the normal journal write lifecycle.

Run `node --test test/backup-import.test.mjs test/portability.test.mjs` and `npm run verify`. For integrated keyboard, narrow-screen and desktop checks, use a fictional journal with two same-day check-ins, a linked review and a draft. Save an encrypted backup, delete one check-in, inspect and cancel the preview, then add just that check-in. Confirm the updated count and immediately download a new encrypted backup. Reopen and verify the draft, review eligibility and absence of duplicates. Test a broken copy and leaving the screen during verification.

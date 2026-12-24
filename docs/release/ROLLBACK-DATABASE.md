# Going back from V4 to an older app: the database of the browser (DRAFT)

> For the owner. Facts were measured with the app built from `main` and the V4 app served at one address in one browser. Nothing on `main` was changed.

## In short

V4 raises the database of the browser from version 5 to 8. No project is changed or lost by that. But **the app on `main` cannot open a version 8 database**, so serving it again after V4 shows an error and an empty list ("You have no local projects yet"), although everything is still there. Serving V4 again shows all projects.

**Do not serve the present `main` as the rescue build for people who have already opened V4.**

## What was measured

| Question | Answer |
| --- | --- |
| Does the upgrade change a project? | No. The rows of the projects are the same before and after |
| What does the app on `main` do after V4? | It opens no project and says that there are none. It changes nothing |
| Does V4 still work after that? | Yes, with the same rows |
| Can `main` read a `.lhproj` from V4? | It shows it, but **cannot save it**: the first change ends with "Revision conflict: expected 2, current 1", and the project is empty after a reload. This is a fault of `main`, not of the file |
| Can `main` read the recovery copy (JSON) from V4? | Yes, as a new project that stays, but without images |
| Can the database simply keep version 5? | No. The new stores (shared images, briefs, folders) must change together with the projects in one transaction. A second database would lose that, and it is the thing that protects against half-saved work |

## What V4 does

- After the upgrade it says once that an older version no longer opens these projects, and offers one ZIP with a `.lhproj` of every project, with images and brief. The copies are for V4 or newer.
- A database raised by a still newer app is refused in plain words ("Nothing is lost: open them in the newer version") instead of a general read error. Nothing is written to it. So the next rollback, to V4, is told honestly.

## Proposal for a rescue build (not done, the owner decides)

A small branch from `main`, prepared **before** V4 is served to anybody:

1. Open the database as it is when it is newer. In `openDatabase()` of `apps/web/src/storage/indexedDbRepository.ts`: on `VersionError`, call `open(name)` again without a version. All stores of version 5 are still there with their old form, and images are still in the old store. Tried on a private copy, 9 lines: both projects are listed and open, an edit is saved, and V4 then opens the same project with that edit.
2. **Make it read-only for such a database**, with the recovery export left on. This part is needed: when the old app edited a project with V4 features, it dropped what it did not know (`surface` of 8 layers were gone) without a word.
3. Without step 2 do not use step 1.

If no rescue build is wanted, the honest rule is: V4 is repaired forward, never replaced by `main`.

## Steps for a rollback

1. Kill switch, as in [STAGED-ROLLOUT.md](STAGED-ROLLOUT.md).
2. If a rescue build with steps 1 and 2 exists, serve it. If not, keep V4 served and repair it.
3. Tell people not to clear the data of the site: that would delete the projects.
4. Say it is done only after a project from V4 has been opened in the build that is served.

# The product page inside the app

The page at `/product` is part of the build. It lists what works and what does not from the same list of actions that the tests use (`apps/web/src/product/workspaceFeatureMap.ts`), and shows a download only for a file with a checksum and a known source.

Checked in Chromium at 390 and 1440 px on the built app: the layout of the phone width and every link. Tests: `apps/web/src/product/go16.test.tsx`. Not checked: a real phone.

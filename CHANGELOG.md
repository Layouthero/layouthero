# Changelog

## 0.5.5, pre-alpha, 2027-01-01

- **Shapes**: draw arrows, polygons and stars. The number of sides or points, the depth of a star and the rounding can be changed later, by a number or by dragging a handle on the canvas.
- **Arcs and rings**: an ellipse can be opened into a sector or an arc and given a hole, and closed again.
- **Line ends**: an arrow, a triangle, a circle, a diamond or a bar on each end of an open line.
- **Pencil**: draw by hand with a mouse, a finger or a stylus. The line becomes one smooth path, with low, medium or high smoothing, and an end near the start closes it.
- **Outline stroke**: turn a stroke into a filled shape.
- **Flatten**: join several layers into one path. Outline stroke and Flatten first say what would be lost, such as a shadow or a link.
- **Convert to path**: a shape can become an ordinary path when its points have to be moved.
- **Command line and agents**: insert and change shapes and lines with `layouthero shapes` or the MCP tool `shapes`.
- **Edit any path**: move, add and delete points on every path, also one with several parts, a hole or a turn. Make a point a corner or smooth, and bend a segment by dragging it.
- **Join, break, open and close**: connect two ends, cut a path at a point, or join two path layers into one.
- **Many points at once**: choose them with a box or a lasso, then move, delete or change them together.
- **Paths that stretch**: a path drawn with the pen, the pencil, the line or the arrow stretches with its box when the box is resized.
- **Fixed names**: the first rectangle, path or line drawn after another kind of drawn layer is called number 1. It was called number 2.

A shape, like any path, draws a shadow with a hard edge and has no inner shadow. It has no rounded box corners, only its own rounding, and no stroke on single sides. The export of a shape that fills or hugs its space keeps the outline of the box it has at export. The arrow, polygon, star and pencil tools have no keyboard shortcuts of their own. The points of a path with more than 2,000 of them cannot be edited, and points of a turned layer do not snap.

Projects without the new things open as before. A project that uses a shape, a line end, or a path drawn or converted in this version needs 0.5.5 or later: older versions refuse to open it and leave the file as it is.

## 0.5.4, pre-alpha, 2026-12-31

- **Links**: a layer, or a stretch of text, can lead to a page of the site, to a place on a page, or to an address. The inspector has a Link section with a list you can search, and the bar over a text has the same field.
- **In the exports**: HTML, React and Tailwind write the links. A heading keeps its tag around the link, and a website for different widths leads to the screen of the right width.
- **In the preview**: links of layers and texts work; follow one to a page or a place and go back to where you were.
- **Broken links**: a link whose page or layer is gone stays in the file and is listed; undo brings the target back. Deleting a page or a layer says first how many links lead there.
- **Home page**: the page list marks the first page as the home page, and any other page can be set as home.
- **Lighter website files**: the website ZIPs hold only what a site serves. Notes for the developer, the React file and the hashed list are downloads of their own.
- **Search and sharing**: give each page a title, a description, a name in the address and a social picture, and the site an address and an icon. The website export writes the tags, `sitemap.xml` and `robots.txt`.
- **Published addresses stay**: once the site has an address, renaming a page does not move its file, and the app asks before a change of the home page renames files.
- **Hidden pages**: ask search engines not to list a page or the whole site.
- **Files of your own**: keep up to 20 small text files beside the pages, such as `llms.txt`, `.well-known/security.txt` or a `robots.txt` you wrote. The website export puts them where you say.
- **Command line and agents**: set and read the same links and files. A private layer is never named and never a target.

PNG, SVG and PDF files carry no links; the export window says so.

Projects from 0.5.3 and older open as before. A project that uses a site link, the search and sharing settings or files of its own needs 0.5.4 or later: older versions refuse to open it and leave the file as it is.

## 0.5.3, pre-alpha, 2027-01-01

- **Fixed in the preview**: Back restores the scroll position. A clipped link only responds inside its frame, and the clickable area follows the rotation of its layer.
- **Fixed on phones**: Long names wrap inside messages and the component inspector.
- **Tags and headings**: say what a layer is on the web page, such as a heading of a level, navigation, a list, a form or a button. HTML, React and Tailwind exports write it, and the page looks as before.
- **Page outline**: see the headings and landmarks of a page in order, jump to any of them and change a heading's level there.
- **Screen readers**: give pictures alt text or mark them decorative, and name buttons, links, landmarks and drawings. The exports carry it.
- **Language**: choose the language of the project and of a page. It is written into the exported page and picks the local letter forms.
- **Command line and agents**: set and read the same tags, roles, descriptions and language.
- **Check before you publish**: `layouthero check-site` and the MCP tool `check_site` list what an exported page or screen still lacks: alt text, names and addresses, headings, landmarks, language, and the existing checks for contrast, small targets, missing files and fonts, and cut text. The checks never block an export.
- **Site checks in Deliver**: the same checks as a card above the web downloads, with "Show" and a way back, dismissal with a reason, and safe fixes (alt text, names, language, heading levels) as one edit and one undo step.

Inside an instance, one layer cannot have a tag or a description of its own. PNG, SVG and PDF files carry none of this. A link has no address yet. The outline and the tags have not been tried with a screen reader.

Projects from 0.2.7 and older open as before. A project that uses tags, roles, screen reader descriptions or a chosen language needs 0.5.3 or later: older versions refuse to open it and leave the file as it is.

## 0.5.2, pre-alpha, 2026-12-31

- **Arrange screens for a width**: get a proposal for how a screen should look in a new width range, with smaller padding and headings, rows that wrap and fewer columns. See it now and after, switch off any change you do not want, and apply the rest in one undo step. The other widths stay as they were.
- **Text per width**: give a text its own size, line height and letter spacing in each width range, so one heading is large on a desktop and small on a phone.
- **Variants that follow the width**: name a variant like a width range, and instances in a frame of that range are drawn with it. A variant chosen by hand stays.
- **Edit the code**: change the HTML and CSS of a frame and see it on the canvas as you type. Apply makes it one undo step, after a list of layers that would go and tokens that would come off.
- **Your units and colors**: read sizes in px, rem, pt or dp and colors as HEX, RGB, HSL, OKLCH, SwiftUI, Android or Flutter, for a design drawn at 1x, 2x or 3x.
- **Older versions**: a project that uses text per width or variants that follow the width needs 0.5.2 or later; an older version says so and leaves the file as it was.
- **Fixed on the canvas**: "Canvas warnings" no longer cover the first tools when a panel leaves the canvas little room.
- **Fixed on a tablet**: where the tools stand in two rows, the notes of the canvas, the bar of the chosen layer and the messages stand above both. They covered the upper row. Beside the assistant every tool can be reached on a smaller tablet too.
- **Fixed in the plan**: words you are still typing are kept when you leave with the browser's Back, and a long name no longer makes the page scroll sideways in Safari. A removed person or requirement is not used by new entries, and Enter that only ends a composed character changes nothing.
- **Fixed in what the plan counts as drawn**: a state no longer counts because of a frame of another screen or a word in the screen's own name. Names in Cyrillic, Greek, Chinese and other letters count now.
- **Fixed for agents**: MCP answers and the assistant no longer pass on the names of variables, components, styles or texts that only hidden or private layers use. `inspect` says when it leaves out how a layer looks.
- **Fixed in exports**: when an instance gives a private layer its words through a variable, those words stay out of the exported page and the handoff bundle. A section that holds only private frames stays out of the bundle too.
- **Fixed in React exports**: in Chrome on Linux a text could be a few pixels narrower or wider than on the canvas, and what fits around it too. The exported stylesheet now asks for exact letter widths, as the HTML export does.
- **Fixed in Deliver**: the files are made again when the project changes on that page, as after a new export area. The older ones were offered without a word.
- **Fixed in exported pages**: a layer pinned to the middle stays there in a parent that turns out smaller than it, and a grid that hugs its columns is as wide as on the canvas.
- **Fixed for pinned layers**: the handles and a typed position or size work on a layer that is pinned to its frame, also between two pins, and the layer can be moved out of the frame in the layer list. A layer that filled its row keeps its drawn size when it leaves it.
- **Fixed for the handles**: a layer stops at its smallest and largest size and its other side stays in place; it slid along with the pointer. On a screen drawn with a width range, a layer with its own size there takes the new one; nothing moved, and another width changed unseen.
- **Fixed when grouping and detaching**: "Group", "Frame selection", "Ungroup", detaching and switching a layout off leave the picture as it was: pins, margins, alignment, cells, fill, turned layers and shadows, also at another width and inside a slot. A layer that fills up to a largest size stays in the middle when you group it.
- **Fixed for hidden components**: a hidden main layer hides its instances on the canvas and in every export alike, and "Visible" switches one instance back on.
- **Fixed for the color of an instance**: it is seen over a saved style and over the fills of the component, also on an instance inside a component.
- **Fixed for percent sizes**: choosing a percent in a grid or a slot keeps the size of the layer, and a height in percent no longer becomes 0 in a row that nothing else makes higher. Such a layer also keeps its length when it is grouped and ungrouped, even if it is set to fill as well.
- **Fixed for components that wait**: when instances still use something you removed from the source, the inspector says so.
- **Fixed in making a component**: a pinned layer and a group with a mask can become a component. Both were refused.
- **Fixed in copying between projects**: a component with locked values, a deprecated component that names its replacement, and a frame whose line grid follows a text style can be pasted into another project. The paste was refused. A component with locked values can also get a new variant again, and saved styles and variables of the variants inside a component come along.
- **Fixed in pasting**: a layer pinned to both sides of its frame can be pasted into another frame, one that is pinned at one width only onto the page, and a locked one into a group. The paste was refused.
- **Fixed in pasting**: a layer that filled its parent keeps its drawn size when it is pasted over another one, or into a grid or a wrapping row, where its height became 0 px.
- **Fixed for groups**: a group that holds a locked layer follows its other layers when they move or change size, and the locked one stays in place. The edit was refused.
- **Fixed in the weight menu**: a weight between the steps, as a variable font may have, is shown as it is, not as the lightest one.
- **Fixed in deleting variables**: a variable that an instance had set for itself in a fill, a stroke or a shadow could not be deleted, even after you confirmed it. The variable now goes and the instance keeps its look.
- **Fixed in deleting variables**: deleting one that an instance had set for itself (a color, a radius, a size, a text or a property) no longer changes the instance without a word. It keeps its look, and where that is not possible the window names the layers before you confirm. Shadows from a variable in a variant stay too.
- **Fixed in saved styles**: deleting one no longer takes the look away from instances that had chosen it. Where corners cannot be kept on an instance, the window names it before you confirm.
- **Fixed in fonts**: a project font that only a mode of a variable uses can no longer be removed by mistake, and a missing font named in a mode is found by "Replace fonts".
- **Fixed in deleting a component**: the window counts the prototype links that change its instances from another layer, such as a button. It counted only those on the instances themselves.
- **Fixed in "Replace with component"**: it counts the links of a page once when several layers are chosen, keeps the link of a frame that closes an overlay, and is no longer refused when a link changes an instance inside the replaced layer.
- **Fixed in deleting variables**: one that a variant used in a fill, a stroke or a shadow of its own (an agent or the command line can set this) was deleted as unused, and the picture changed. It now counts as used, and each item keeps the value it showed.
- **Fixed in the preview**: deleting a layer, a screen or an instance takes its prototype links with it in the same step, undo brings them back, and the editor says how many went. They stayed in the file, and the preview listed them as problems.
- **Fixed in the preview**: a link whose layer, screen or instance is gone says "deleted layer" or "deleted frame", not an internal id, and each such problem has a "Remove link" button.
- **Fixed in the preview**: a control with a link that opens after a delay keeps its own name for a screen reader.
- **Fixed in the windows that delete something**: a long list of names ends with how many it leaves out, as in "and 2 more". It ended in three dots.
- **Fixed in Polish**: the window that deletes one saved style no longer speaks of several.
- **Fixed for width ranges**: switching a layout on or off, "Add auto layout", "Group", "Frame selection" and "Ungroup" keep the sizes of the layers at every width, not only at the one you see.
- **Fixed for width ranges**: a copy stands beside its original at every width, "Fit content", "Fill parent" and the arrow keys in a grid change what you see, and a layer that only one width shows can be edited there. It was refused as hidden.
- **Fixed for width ranges**: a layer moved or pasted to another frame or page keeps its drawn size and the values of its ranges. The move was refused where a range had pins.
- **Fixed for width ranges**: a side in percent that you make fixed keeps its drawn size at every width, and a screen reader says the size of the chosen layer at the width you see.
- **Fixed in "Fit content"**: a frame fits a text, a hugging layout and a layer sized in percent as large as they are drawn, not by a size stored earlier.
- **Fixed for locked layers**: switching a layout off no longer moves them.
- **Fixed for the assistant**: when it switches a layout off, the layers stay where they are.
- **Fixed in "Colors typed by hand"**: layers that take their fill from a saved style are no longer listed. Linking the color took the style off and drew the color twice.
- **Fixed for percent layers**: "Add auto layout" keeps their size, and a frame sized in percent keeps its percent when its own layout is switched off.
- **Fixed in the exported code**: with a token on the gap, the rows of a wrap or a grid keep their own gap. A layer set to Fill in a frame without a layout has its drawn size, no longer the size of the frame.
- **Fixed for tokens**: a token that a layer has under a saved style is counted in the library, and can be deleted. It was shown as used nowhere, and the deletion was refused. Deleting it leaves the style on the layer.
- **Fixed in the number of audit findings**: a set of variants with no focus look, or a missing picture that several frames use, was counted once more after every edit and stayed after you repaired it. Each is counted once now.

## 0.5.1, pre-alpha, 2026-12-30

- **Its own place in a layout**: give one layer its own alignment, margins on each side, and let it keep its space while it is hidden.
- **Percent sizes**: make a width or a height a percent of the parent or of the main frame, with the size in px beside it. Choosing a percent keeps the size the layer has. Review names a percent that has nothing to be a part of.
- **Space**: space around or evenly, place the rows of a wrap, let items overlap with a gap below zero, and choose whether strokes take space.
- **Order**: lay a row or a column out in reverse, put the first layer on top, or give a layer a stack order of its own.
- **Everywhere**: all of it can differ per width range, and HTML, React and Tailwind write it.
- **Older versions**: a project that uses these needs 0.5.1 or later; an older version says so and leaves the file as it was.
- **Browsers**: in Safari a reversed row or column that spreads its layers around or evenly, and has no room for them, starts them at the other side than the editor.
- **Fixed in pictures**: a frame left of or above the corner of the page is shown whole in Explore, Review, Deliver and the pictures of a proposal. A part of it was cut off.
- **Fixed in Review**: the quality check says what it waits for until its first result is seen. On a slow computer its card stood empty for some seconds.
- **Fixed in the assistant**: the first click on "Apply change" or "Reject proposal" counts while the cursor is still in the question field or a picture is just arriving. Both buttons stand at the foot of the panel from the start, and the keyboard focus stays in the panel afterwards.
- **Fixed in the assistant**: a question goes on while you open another page or Review, and its answer says what it was about. "Retry" after its layers were deleted sends nothing; it sent all public layers of the project. What you apply is what the pictures show, also in a group. One press sends one question, and "Cancel" always ends it.
- **Fixed in words**: Review, Explore and an out-of-date proposal name layers, fields and values as the inspector does, and a layer or a page without a name is called so. They showed ids and stored values. When a locked layer is in the way, the assistant says so, and so it does when a proposal changes nothing.
- **Fixed for layers and pages without a name**: when a file or an agent brings one, the layers, the page list, the history, messages, Deliver and Preview say that it has no name. These places were empty. A component made from such a layer gets a name, and an exported page without a name has the title of the project.
- **Fixed in Review**: a proposal applied in parts is no longer called out of date by its own steps, and "Generate again" asks its question again, also with an empty field.
- **Fixed in large pages**: a page too large for a picture of its size, such as three screens side by side, is drawn smaller. There was no picture.
- **Keyboard**: Escape closes the assistant while no question runs.
- **Fixed in Safari**: Enter that only ends a composed character, as in Japanese or Chinese, no longer sends the question to the assistant or closes a field.

## 0.5.0, pre-alpha, 2026-12-30

- **Grid sizes**: give each column and row of a grid its own size: a share of the space, pixels, its content, or its widest item.
- **Add and remove**: add, remove and move columns and rows, or type how many rows there are.
- **On the canvas**: drag a line to resize a column or row, drag its header to move it, double-click a line to take the size back.
- **Browsers**: Firefox and Safari can place a few combinations of content and share sizes differently from the editor.
- **Items in cells**: give a layer its own column and row, several rows, and an alignment in its cell.
- **Layers follow tracks**: adding, removing or moving a track moves placed layers with it, and Review names a grid seen in another order than it is read.
- **Frame from cells**: frame a rectangle of cells into a new frame that fills them, taking the tracks and gaps of the range. Drag across empty cells, use the arrows, or set the columns and rows in the inspector; layers wholly inside move in with their places kept, and a layer reaching out stays and is named.
- Fixed: after a button of the inspector that takes itself away, such as "Reset" on a value of an instance or "Reset to text style", the keyboard focus stays in the panel. It was on nothing.
- Fixed: "Automatic" beside the settings of an underline, in the bar over a text, looks like the other buttons of the app. It had the look of the browser.
- Fixed: a press in a text after a field of the bar over it, such as the size, puts the caret where you press. The earlier selection came back, so the next letter wrote over it, or the text lost the focus.
- Fixed: Escape under a slider that is being dragged ends the drag. Moving on and letting go stored a value.
- Fixed: in the token library the keyboard focus stays in place after "Save", after deleting several tokens and after adding a collection. It was on nothing.
- Fixed: in Polish the token library writes parts of a number with a comma everywhere, also for gaps, corners and text styles.
- Fixed: a picture that only an instance has, chosen with "Replace picture" or as a fill, is drawn on the canvas, in the preview and in pictures you export. It showed stripes. The message after "Replace picture" names the layer.
- Fixed: a tab in a text, such as one pasted from a spreadsheet, is drawn as a space, also in exports. It was an empty box.
- Fixed: a layer pinned to the middle and larger than its parent stays in the middle in exported code. It stood at the left or top edge.
- Fixed: the lists of pictures for a fill, a stroke and an instance show the names from the Assets panel. They showed codes such as "asset-3fa9c1d2".
- Fixed: "Layers inside" of an instance shows the color and the text size a token gives in the mode of its place. It showed the values of the default mode.
- Fixed: after a mode is renamed in the mode table, saved or not, the keyboard focus is on the button of its menu. It was on nothing.
- Polish: the check against the design system says "w 1 miejscu", and the note about a layer wider than its grid has no wrong plural.
- Fixed: `layouthero mcp serve` answers `ping`, tells its version, stays silent on notices, and takes a message whose text holds a line separator (U+2028). It answered such a message with two errors.
- Fixed: `layouthero mcp approvals` shows a changed color as one value such as `#1E1E1E`, does not say that the layers of a renamed page moved, and lists apart the proposals that no longer fit the document.
- Fixed: `--help` after a command of `layouthero` gives the help without an error.
- Fixed: after an agent's change that uses a feature new to the file, such as a saved style, a person can approve the next proposals. Each one was called outdated until the agent loaded the file again.
- Fixed: `export_picture` draws a design in which an agent has just turned on color emoji or the Japanese, Chinese or Korean font, and says what to name when it gets neither layers nor an export area.
- Fixed: `layouthero picture`, `export-all`, `export-assets` and `code propose` make the folder of `--out` when it is missing. They ended with a system error.
- Fixed: the `audit` tool of an agent does not judge the contrast of text or controls over a private or confidential layer. The answer said how light that layer is.
- Fixed: Review names a layer that stands inside a component, together with its component. It said the layer was removed from the document, and its button led to a page without the layer.
- Fixed: on a Mac, `layouthero code compare` draws the letters of the design and of the page with the same smoothing. It reported the texts of a correct page as different.
- Fixed: an export without private layers no longer carries their words as the value of a text variable that only those layers use.
- Fixed: a drawing whose color comes from a variable is exported in that variable, not in the color the layer held before it.
- Fixed: an exported icon follows a box that fills, hugs or changes with the width. It kept the size it was drawn at.
- Fixed: a large SVG picture stops the page for a shorter time when it is drawn or exported.
- Fixed: an agent is not told of a saved style, a variable or a component that only withheld layers use, and a change of a color or a font it proposes leaves them out. `colors`, `change_color`, `replace_fonts`, `inspect` and `audit` named them or their values.
- Fixed: the code export of a page with thousands of layers stays quick. 5,000 texts in one frame took about four times as long.
- Fixed: a drag of a point of a drawing that the device cancels, or that is overtaken by another change, leaves the drawing as it was and says so. The move was written later, or over the other change.
- Fixed: a layout that an agent sends without padding is refused with a sentence that names it, not with an internal error.
- Fixed: the hint of the width view does not touch its Close button.
- Fixed: every command of `layouthero`, and its server for agents, reads a JSON design whose ids are written as plain text, the way LayoutHero writes them itself. Most commands refused it with "Expected Id object".

A project with sized columns or rows, or with a layer that takes several rows or has its own cell or alignment in it, needs 0.5.0 or later: older versions refuse to open it and leave the file as it is. Other projects open as before.

## 0.4.14, pre-alpha, 2026-12-29

- **Check against the design system**: colors, text styles, gaps and padding and corners written by hand where the file has tokens for them, with their places. Link the ticked ones in one step, or accept a value on a page as it is. Fonts, duplicate components and components missing from the library version in use are listed too.
- Fixed: deleting a layer that masks another one, or that is a part of a boolean shape, says which layer needs it. It said only that the change can't be made.
- Fixed: on a phone the keyboard focus is on the canvas after a page is chosen in the Layers panel. It was on nothing.
- Fixed: after a section is made, renamed or deleted, or a frame is taken out of it, the keyboard focus stays in the list of sections.
- Fixed: in Review and Deliver, the note about a prototype link to a frame that is gone names the layer, in the language of the app. It was in English and showed ids.
- Polish: a link is "link" everywhere. Prototype links had another word.
- Fixed: in the form of a color without a color of its own in the dark theme, the field of the dark theme shows the light color. It kept the color from before the change.
- Fixed: "Replace a color" stays quick in a file with hundreds of components. Before, it read the whole page again for each of them.

Projects open as before, and no project needs a newer version because of these.

## 0.4.13, pre-alpha, 2026-12-29

- **Replace a color**: change one color everywhere in one step, after seeing where it is and what stays. One undo brings it back.
- **For agents**: one color changed everywhere. You see every place before you approve it.

Projects open as before, and no project needs a newer version because of these.

## 0.4.12, pre-alpha, 2026-12-29

- **Rename many layers**: find and replace in names, or change their letter case, on one page or all of them. You see every new name before anything changes.
- **For agents**: layers renamed by a rule. You see every new name before you approve it.
- **Fixed**: after the preview the keyboard works on the canvas at once, a click on the edge of a menu no longer stops its keys, a click right after a wrong value in a field is no longer lost, and the preview shows the whole sentence about a broken link.

Projects open as before, and no project needs a newer version because of these.

## 0.4.11, pre-alpha, 2026-12-29

- **Duplicate a page**: the copy brings its screens, links, sections, export areas and guides.
- **Move to another page**: send layers to another page from their menu. Before the move you see which links would be removed. Locked layers stay. You also see which layers leave the source of a component or stop being hidden or private.
- **Delete several pages**: choose them in the page list and delete them in one step. One undo brings them back.
- **Page actions**: rename, move, duplicate and delete are one button on the row of the open page, always in sight, with their keys.
- **Working in a team**: if one person moves a screen to another page while another links to it, you choose whether it moves or stays. No link is removed without asking.
- **Fixed in team copies**: a layer that one person moved out of a page, frame or group and then deleted that holder is no longer lost when the two versions are combined.
- **For agents and the command line**: a page is duplicated and layers move to another page with commands. A proposal says what moves where.

Projects open as before, and no project needs a newer version because of these.

## 0.4.10, pre-alpha, 2026-12-29

- **Copy style takes the whole look**: fills, strokes, shadows, blur, blend mode, corners, opacity, tokens and saved styles, and typography between texts.
- **Paste style keeps your layout**: auto layout and sizes are no longer pasted unless you tick them.
- **Paste parts…**: choose what to paste from what you copied, and see beforehand what a layer cannot take.
- **Copy one thing**: a single fill, stroke or shadow, a whole list, or the corners.
- **Every kind of layer**: instances take what their component allows, locked and hidden layers are left out, and one message says what happened.
- **Between projects**: values arrive as you saw them; what the other project lacks is named.
- **Folders for saved styles**: a `/` in a name makes a folder. Rename it, move a style up and down, duplicate one, or delete the whole folder in one question. The layers keep their look, and one undo brings it back.
- **Corners in a style**: save a round layer's corners with it, and update a style with them.
- **Reset to text style**: see what stands over a layer's text style and take it all away at once; color, underline, links, case, alignment and lists stay.
- **New commands**: Save as style and Reset to text style, in the command list without a default key.
- **In the selection**: see every color, font, text size, corner, gap and padding in the layers you have chosen, and change one of them everywhere at once; one undo brings it back. Locked, hidden and in-instance layers are left out and counted.
- **Paste to replace**: swap the chosen layers for what you copied, in the same place. It says what goes, and one undo brings it back.
- **Paste into several frames**: choose two or more frames and paste once.

A project with a saved style that keeps corners needs 0.4.10 or later: older versions refuse to open it and leave the file as it is. Other projects open as before.

## 0.4.9, pre-alpha, 2026-12-29

- **Select the same**: choose all layers with the same color, fill, stroke, font, component or token, from the command list.
- **Across screens**: select a title in one screen and choose its counterparts in the others, then change all their words at once.
- **Keys**: parent, children, siblings, next and previous sibling, invert and matching layers.
- **Many layers at once**: locked and hidden layers stay as they are, the rest change, and one undo restores them.
- **Filter by kind**: show only texts, frames, pictures, components and other kinds in the layer list.
- **Show only selection**: hide the rest of the page while you work. Nothing about it is saved in the file.
- Fixed: after "Rename layers", "Find & replace…" and a refused restore from the history, a message took up to half of the editor window and stayed there. The canvas keeps its room now, and the messages say "1 layer" or "3 layers" without a version number.
- Fixed: a page deleted while it is open is named in the message, and the next page opens. Before, the message said that the page is not in the project and the first page opened. The same now holds for an undo that takes the open page away: the page seen before opens.
- Fixed, Polish: messages about a locked or hidden layer begin with "Warstwa", so they are right for every name. The lists of "Rename layers" and "Find & replace…" no longer write the name of a layer that stays twice.
- Fixed: in browsers built on Chromium, a click on the text of "Layer list shortcuts" could end the tab. In others it closed the list.
- Fixed: what the editor said about a step, such as "Layers deleted: 1.", goes when the step is undone or something else is changed. Before, it stayed under a layer that was back, and "Mask created." stood beside "Undone".
- Fixed: when a locked layer inside or above the chosen one stops an edit, the message gives its name.
- Fixed: "Area from selection" says which area it added, and "Add auto layout" on several layers says that it added one.
- Fixed: after a page is deleted or moved, the message about it stands once, not twice.
- Fixed: when the browser gives no access to the clipboard, "Paste in place" and "Paste style" say what helps each of them. Before, both named the shortcut of a plain paste.
- Fixed: aligning a layer in the moment after a project is opened says that the canvas is not ready yet. Before, it said that the layer is not on the canvas.
- Fixed: in the list of the fonts installed on your computer a row keeps its height when its sample is drawn. Before, the rows moved while you scrolled and a click could miss the font you meant.

## 0.4.8, pre-alpha, 2026-12-29

- **Zoom to a value**: click the percent and type any zoom from 10 to 800 %.
- **Zoom tool** (Z): drag an area to fill the view with it.
- **Next and previous frame** (N, Shift+N): go through the frames of a page as you read them.
- **Resize with the keys**: Cmd or Ctrl with an arrow; add Shift for a big step.
- **One undo for a held arrow**: however long you hold the key.
- **Your own arrow steps**: set the small and the big step in the keyboard settings.
- **Your keys stay yours**: a new shortcut never takes a key you gave to another command.
- Fixed: the window that renames layers keeps the layers and the page it was opened for, also when they change under it.
- Fixed, touch screens: the lists and check boxes of editor windows are as high as a finger needs.
- Fixed, export: in a grid of a fixed or limited height, cards could lie over each other on the page. They keep the height they have in the editor.
- Fixed, export: a layer set to Fill with a maximum stood at the start of a centered or end-aligned row or column. It now follows the alignment.
- Fixed, export: layers set to Fill share the room equally, also when their padding or their minimums differ.
- Fixed, export: a justified grid that hugs its content could be 0 px wide on the page.
- Fixed: a frame counts every line of a text, a wrapping frame or a grid that hugs its content up to a maximum. Before, it could be one line too low.
- Fixed: in a grid and in a wrapping frame, a layer with its height set to Fill is at least as high as its own content. Before, it could shrink to 0 px or let its content stick out.

## 0.4.7, pre-alpha, 2026-12-29

- **Equal spacing**: while you move a layer, it snaps to the distance its neighbors have, and the equal distances show their number.
- **Tidy up**: put the selected layers into even rows and columns with one button (Alt+Shift+T).
- **Spacing**: set one gap for a row or column, or pack it together (Alt+Shift+P).
- **Align to one layer**: choose the layer that stays, and the others line up with it.
- **Gap and padding on the canvas**: drag a handle of an auto layout, or click it and type a number. The outline, the size and the numbers in the panel follow the handle.
- **Even spacing by handle**: change the spacing of evenly placed layers, or drag one onto another to swap them.
- **Fit and fill**: double-click a side of a layer to fit its content or fill its parent.
- **Repeat**: drag the handle at a layer's corner to copy it into columns and rows.
- **Arrange by links**: screens that links connect line up in the order a viewer reaches them.
- Fixed: when fonts of two makers are installed under one family name, each style now shows the font's own name, and every one of them can be added to the project. Before, their rows looked the same.
- Fixed: messages with a number are right in English: "Deleted 1 layer", no longer "1 layers", and no more "4 layers is".
- Fixed: the overview map in the corner of the canvas leaves out hidden frames, and Page Down in it no longer leads to them.

## 0.4.6, pre-alpha, 2026-12-29

- **Guides**: drag a guide from a ruler onto the page or a frame. Set its exact position and color, lock it, or drag it back to remove it.
- **Row and square grids**: beside columns, a frame can have rows and a square grid.
- **Grids your way**: show or hide all grids (Shift+G), show a pixel grid, and give new frames on your computer the grids you saved.
- **Snapping**: layers and export areas snap to guides and to every grid.
- **For agents and the command line**: guides are added, changed and removed with commands, and agents read guides and grids.
- **Never in exports**: guides and grids are in no export, preview or thumbnail.
- Play: a click that changes a component on an overlay draws only the overlay again, no longer the screen under it as well. The change shows sooner, most of all over a large screen.

Projects without them open as before. A project with a guide, or a row or square grid, needs 0.4.6 or later: older versions refuse to open it and leave the file as it is.

## 0.4.5, pre-alpha, 2026-12-29

- **Moving pictures**: a GIF you add keeps moving in Play, on overlays and in the exported page. In Play, `Alt+M` or the button in the bar stops and starts it. For people who ask their system for less motion, Play starts stopped and the page shows the first frame. The canvas, thumbnails and picture files show the first frame. A switch in the "Image" section keeps one GIF still.
- React export: an icon colored by a token now takes the color of the mode of the frame it stands in. Before, it kept the color of the default mode.
- MCP server: after an assistant detached an instance, the answer could hold the id of a private layer. It no longer does. Names and contents were never in it.
- Rulers: after the view was moved or zoomed, the numbers and the marked part of the chosen layers stood in the wrong place. They count from the document's 0 again.
- The menu of a layer opened with Shift+F10 or the menu key opens at the layer also after the view was moved.
- Command list (Mod+K): Enter runs the first command that can be used. Before, a search could mark one that was switched off, and Enter did nothing.
- The menu of a mode in the table of modes, and the menu of a page on a tablet, open over the window. Before, the box they stand in cut most of their entries off.
- "Copy style" of a layer with a gradient, and "Paste style": the gradient comes along. Before, the other layer lost its color and got none. A plain color now takes the place of a gradient too, instead of lying hidden under it.
- Rulers: their numbers can be read in the dark theme, and the note about missing characters no longer lies over them or under the zoom controls.
- Column and baseline grids of a turned frame are drawn turned with it, and layers no longer snap to where they would stand upright.
- Review: the page answers while the design is checked and while the pictures of its pages are drawn, also those with large photos. Before, a project of twelve screens held it for about a second in Chrome and for several seconds in Firefox. While a design with a result is checked again, the message stands in the place of the result, and nothing under it moves.
- A point of a path that is dragged while the path changes by a key, by the assistant or by another person: the change stays and the drag is dropped, with a message. Before, the drag wrote the old path over it.
- Copied layers that cannot be read (damaged, or from a newer version) are refused in words. Before, their data was pasted as a text layer.
- Pasted text that holds half of a character, as some programs cut it, gets the sign for an unknown character there. Before, the canvas could not read such a design.
- "Detach" of an instance keeps where it stands: its pins, the columns it takes in a grid and its own values for a range of widths. Before, they were lost, and the layer could take on such values of the component. In a project saved after such a detach they do not come back by themselves.
- "Detach" also keeps a color, a text style and a radius that the instance had of its own over a variable or a saved style of the component. Before, the layer went back to the variable or the style. In the command line and for agents, an instance under a pinned library version now detaches with the layers of that version, as in the editor.
- "Push to component" writes every value into the source layer of the component as well, also opacity, an icon, a whole text and a variable. Before, some stayed out, and the next update of the component from its source took them away again. A pushed value now wins over a variable or a saved style of the component's layer, as it did on the instance; before, it went away without a word. A value that a component has no field for stays on the instance. If the source layer waits with a change in the same field, the push is refused and says so. A whole text and its letters pushed together give the letters the instance showed.
- "Replace with component" takes over for a range of widths only the place of the layer: whether it is shown, its pins and its columns. Before, the size and the layout of the old layer came along and bent the component. It also works in a slot that takes only so many layers and is full.
- Play: a click that only changes the variant of a component, with a dissolve, fades to the new state again. Since 0.3.8 the fade could run over the old picture, and the new one jumped in at its end, most of all on large screens. A moving picture of the new state also waits for the new picture.
- The panel: a font size changed with the arrow keys is kept. Before, the text was drawn in the new size while the key was held and went back to the old one when it was let go.
- While a number is held in the panel, the outline of a layer that fits its content, its size and W and H go along. Before, they kept the old size until the key or the mouse was let go.
- `layouthero mcp approvals approve`: a proposal that was rejected or revoked in another terminal while the question stood is no longer approved by the answer, and one that is outdated by then is refused. Before, the last answer won.
- A design with a layer, page or component id of more than 128 bytes in other letters than English ones is drawn. Before, the canvas refused it, although the id was within the 128 characters allowed.
- A text in Medium, SemiBold or Bold whose box fits its words stays on one line when it holds a comma and a space, as in "Lisbon, PT". Before, it was broken in two. In a box of a fixed width a line now takes a last word that just fits, and a word that does not fit by a pixel, as in Arabic, goes to the next line.
- A frame made smaller could hold two layout grids that no longer fit, and then neither could be removed or hidden. Each can now. For a screen reader the delete button of a grid is named by its number, not by an internal id.
- An export area that is moved snaps to layers and grids, as it did when it was drawn or resized. Mod leaves it where it is let go.
- The parts of "Tokens in a file" and "Exchange with another program" in the library no longer touch each other.
- A command sent again under the same key, after a component had followed it, gets the same answer as the first time. Before, it was refused.
- The two arrows that move one of several fills, strokes or shadows up and down stand beside each other in its row. Before, the second one stood alone under the row.
- In an exported grid, a layer that fills its cell but has a maximum size now stands in the middle or at the end of the cell, as on the canvas, in HTML, React and Tailwind. Before, it stood at the start.
- The points of a path can be taken with a finger from 22 px away, as with the other tools; a mouse keeps 8 px. When a finger is near two points, the nearer one is taken.
- A touch that the system cancels while a point of a path is dragged leaves the path as it was and stores nothing. Before, the dragged picture of the path stayed.
- Pictures for agents: a private or confidential layer that sizes itself to its content could move the layers around it, and so tell something about what it holds. It now takes its place by its stored size.
- For agents: a component built on a private layer could be used, renamed or removed by its id, and was counted and listed by id. It is now treated as not there.
- Assistant and agents: a proposal could unlock a locked layer and change it, or change a locked layer of a component through the component. Both are refused now.
- For agents: a name or a text equal to the id of a private layer was refused and so gave the layer away. It is accepted now.
- For agents: an error message could show how many private layers a design holds. It no longer does.
- For agents: a proposal naming a picture or a font file the design does not have is refused right away, not after you approved it.
- For agents: a malformed component command now gets an answer that names the field.
- For agents: on a large page a screen could be missing from the summary of the design. Screens are listed first now.
- Command line: a long answer piped into another program could be cut off. It arrives whole now.
- For agents: the tools for missing fonts listed private layers by name. They now leave such layers out, and the layers keep their font.
- "Copy style" of an instance copies the look it shows: the fills, the color, the clipping, the text look, the corner variable and the saved style that come from its component, and its own values over them. Before, the empty shell of the instance was copied and the other layer got a wrong look.
- "Paste style" no longer turns the other layer when the rotation of the copied one comes from a variable.
- "Paste style" into a project that does not have the saved style of the copied layer brings its look as plain values: the color, fills, strokes, shadows and blur that were seen, in the mode they were seen in. Before, the other layer kept its own look. A style copied in an earlier version pastes as before.
- "Paste style" into a project without a variable of the copied layer gives the value that was seen, in its mode: text size and spacing, a text style, color, shadow, gap, padding and smallest or largest size. Before, the stored number or color came, which nobody had seen.
- The message after "Paste style" names in words what was not taken and what the project does not have. Before, it showed internal names such as token_bindings.fill.
- "Paste style" of a text into a project without its font file: the letters keep their own font and the message names the missing family. Before, the text was set to a file the project does not have, and the paste reported success.

A project with a moving picture needs this version or a newer one; older versions say so and leave the file as it is.

## 0.4.4, pre-alpha, 2026-12-28

- **Files on your computer** (Chrome and Edge on a computer, not on a phone or a tablet): "Open file…" opens a `.lhproj` and connects it; "Save as…" writes to a chosen file; `Mod+S` saves in the browser and then writes the connected file. After a reload, press "Allow" to write again. If the file changed outside LayoutHero, you see what each version holds and choose: keep yours, save as, or open the disk version. Other browsers, phones and tablets download a copy.

## 0.4.3, pre-alpha, 2026-12-28

- **Say once what to export**: give a layer, a frame or an export area its export rows, one for each file: format, size, quality, background, prefix and suffix. They are kept in the project.
- **Presets**: save a list of rows under a name and apply it to other layers. Changing a preset later changes no layer.
- **Export all**: in Deliver, see the list of every file, then download them together as one ZIP. A row can also write SVG or PDF, with their settings; the list names what such a file could not keep as shapes.
- **Folders from names**: a slash in a name makes a folder in a ZIP, also in the ZIP of all areas at 1×, 2× and 3×.
- **Export area tool**: press `S` and drag on the canvas, or make an area around the selected layers. Move and size it with the mouse or the arrow keys.
- **Command line and agents**: `layouthero export-all` writes the same files, and the MCP tool `export_all` answers with them. An agent gets grey boxes in place of private and confidential layers, and nothing of hidden ones.
- **Private layers stay out**: "Export all", Assets and one row leave private and confidential layers out until you tick the box, as for a picture. On the command line it is `--include-private`.
- **Assets**: in Deliver, every icon, picture and export row, each with a thumbnail. Choose a format and size, download one file or everything as a ZIP, or drag a thumbnail to your desktop (Chromium on a computer).
- **Photo data**: a picture that says where or with what it was taken is marked, and the downloaded copy always leaves that out. The picture in your project stays as it is.
- **For developers and agents**: `layouthero export-assets` and the MCP tool `export_assets` give the files with a list of them.

One ZIP holds at most 500 files and 512 MiB, on a phone or tablet 200 files and 128 MiB. A project with export rows or presets needs this version or a newer one; older versions say so and leave the file as it is. Projects without them open as before.

## 0.4.2, pre-alpha, 2026-12-28

- **PDF**: save a layer, a frame, a selection or an export area as a one-page PDF of shapes, with a page as large as what you export.
- **Nothing is lost without a word**: what a PDF cannot express goes in as a picture or is left out, as you choose, and each such layer is named.
- **Command line and agents**: `layouthero picture --out card.pdf` and the MCP tool `export_picture` write the same PDF.

Known limits: text in the PDF is the shapes of its letters, so it cannot be selected, searched or copied. Links in text are left out and listed. A page has at most 19,200 pixels (14,400 pt) a side, and a file at most 64 MiB and 200,000 paths. Soft shadows are pictures inside the file. Colors are RGB.

Nothing new is stored in a project: projects from 0.4.1 and older open as before, and 0.4.1 opens what you save here.

## 0.4.1, pre-alpha, 2026-12-28

- **SVG**: save a layer, a frame, a selection or an export area as SVG, with its text as the shapes of the letters or as text that can be edited, and with layer names as ids if you wish.
- **Nothing is lost without a word**: what SVG cannot express goes in as a picture or is left out, as you choose, and the window names each such layer before you save.
- **Copy SVG code**: from the export window, or with "Copy as SVG" from the menu of a layer or of the canvas.
- **Trim**: cut the transparent margins of a picture, in every format.
- **Command line and agents**: `layouthero picture --out card.svg` and the MCP tool `export_picture` write the same SVG.

Known limits: an SVG has at most 32767 pixels a side, 64 MiB and 200,000 paths. Links in text are left out and listed. Text written as text may look different on a computer without the same fonts. Soft shadows and blur are close to what the editor shows, not exact.

Nothing new is stored in a project: projects from 0.4.0 and older open as before, and 0.4.0 opens what you save here.

## 0.4.0, pre-alpha, 2026-12-28

- **Export as a picture**: a layer, a frame, a selection or an export area as PNG, JPG, WebP or AVIF, at 1×, 2×, 3× or any scale, or at a width or height you give. The window shows the file you will get, with its size, before you save it.
- **Images and PDF in Deliver**: every frame and every export area has "Export…", which saves it in any of the four formats. The card was called "PNG images and PDF" before.
- **Copy as PNG**: put the selection on the clipboard from the menu, the command list or with `Ctrl/Cmd+Shift+C`.
- **Quality and background**: set the quality of JPG, WebP and AVIF, save a lossless WebP, or put a color behind the picture. A JPG cannot be see-through, so it gets white unless you choose.
- **What goes into the picture**: a layer comes alone, with its shadows unless you turn them off. Leave out the fill of a frame, and choose how images are resampled: smooth, sharp or with hard pixels.
- **Shadows of an export area**: the room added for them no longer shows the layers beside the area.
- **Blurs at other scales**: several blurs and a progressive blur keep their strength in exports at 2×, 3× and other scales, and large pictures show no edges with them.
- **Text at other scales**: words with their own size, underlines, paragraph spacing, list spacing and indents now grow with the picture.
- **Private layers stay home**: private and confidential layers are left out of a picture, as of every export. The window names them and lets you include them.
- A picture of several layers where one is hidden shows the others and says which layer was left out.
- A picture is no longer saved with boxes in place of emoji, Chinese, Japanese or Korean letters when their font did not load.
- A picture says which layers could not be drawn, instead of leaving them out without a word.
- A layer placed into a slot of a component can be exported on its own.
- After the first style or link of a text is set from the bar over it, the next key you press goes into the text. Before, it was lost.
- SVG text that begins with a comment is pasted as a drawing. Until now it became a text layer that showed the code.
- Symbols of an icon font: a search typed with spaces finds the exact name first.
- **Command line and agents**: `layouthero picture` writes the same pictures, and the MCP tool `export_picture` answers with one and writes no file. In a picture for an agent, private and confidential layers are grey boxes.

Known limits: AVIF up to 16.7 megapixels, PNG and JPG up to 67 megapixels and 32767 pixels a side, WebP up to 16383 pixels a side. A large WebP or AVIF takes several seconds. Below quality 100 the soft edges of a see-through AVIF can differ slightly. A picture has the same pixels in every browser, except where the design holds an SVG image: each browser draws the edges of those in its own way. The command line and `export_picture` cannot draw an SVG image and say so; export such a design from the editor. Copy as PNG is at 1×. Exporting all areas at once still gives PNG or PDF. A layer exported alone has nothing behind it: it looks as with the blend mode Normal, and a blur of what is behind it shows nothing; export the frame or an area to keep the mix. The first time you use JPG, WebP or AVIF, the editor fetches the encoder, so it needs a network once.

Nothing new is stored in a project: projects from 0.3.14 and older open as before, and 0.3.14 opens what you save here.

## 0.3.14, pre-alpha, 2026-12-28

- The symbols of an icon font in the project are shown in a list, each drawn with the file, with its name when the file gives one and with its code otherwise. The list is searched by name or by code, and works with the keyboard. The exact name comes first, and a symbol with several codes stands there once. "Symbols" stands beside the font of a text, and "Show symbols" in the fonts of the project.
- A chosen symbol goes to the end of the text that is written in that font. With another layer selected it becomes a text layer of its own, 24 px, named after the symbol. It is one step to undo.
- In the exported HTML a layer that holds only a symbol is hidden from screen readers, unless it has a label. The commands `inspect` of the command line and of MCP name the symbols of a text by code.
- A symbol typed after letters that its font lacks is drawn with its own font. Until now it could be drawn with Inter, which keeps another picture under the same code.
- Exported web pages leave behind what a drawing program wrote into an SVG image: its author, comments and the place of the file on a disk. Photos already lost such data.
- An SVG image can be added as drawing programs save it. Until now a file with an XML declaration or a comment before the drawing, or with elements such as `<rdf:RDF>` in it, was refused as an invalid file. An older version refuses a project with such an image.
- The same holds for a file whose DOCTYPE lists namespaces, and for one with editing data of Illustrator in it, as Illustrator writes them.
- The check of an added SVG image looks under every prefix. A script, a style sheet or a link to another site written as `<s:script>`, `<s:style>` or `l:href` passed it. In the editor and on exported pages such an image is shown as a picture, where a browser runs and loads nothing; only the file opened by itself would have.
- The card “Empty page” goes away while the first text of a page is written; it stood over the text.
- History compares everything a project holds. It said “The content is identical.” about two versions that differed only in export areas, prototype links, sections, page or token order, saved styles, token collections, variant sets, project fonts, review marks or width ranges.
- Known limit: a symbol goes to the end of the text; it does not replace marked letters.

## 0.3.13, pre-alpha, 2026-12-28

- **Installed fonts**: add a font of this computer to the project, with its licence stated. A face from a collection (`.ttc`) is taken out by its PostScript name and stored like a file. Nothing leaves the computer.
- **Limit**: only Chrome and Edge on a computer give access to installed fonts; other browsers offer adding a font file instead.

## 0.3.11, pre-alpha, 2026-12-28

- **Chinese, Simplified and Traditional**: text is drawn in Noto Sans CJK, Regular and Bold, the same in the editor, Play, PNG and PDF, and lines break by the rules of Chinese.
- **The right offer**: a document with Chinese letters offers to draw them, the form its letters point to first. When they do not say, you can pick any of the four languages.
- **Language of a text**: "Chinese (Simplified)" and "Chinese (Traditional)" join Japanese and Korean, for a text and as the default of a project.
- **Export**: each text states its language and takes its own font file, cut to the letters of your design.
- **Loaded when needed**: about 8 MB per weight for Simplified and 6 MB for Traditional, only when a document needs it. When you build from source, fetch the fonts first with `node scripts/fonts/fetch-emoji-font.mts`.

A project with Chinese needs 0.3.11 or later: older versions refuse to open it and leave the file as it is. Known limits: Hong Kong letter shapes and vertical text are not supported; a rare letter, or a Simplified-only letter in a Japanese, Korean or Traditional text, shows as a box; a page of Han letters alone is marked with the project's language, while each text carries its own; line ends in an exported page can differ slightly between browsers.

## 0.3.10, pre-alpha, 2026-12-28

- **Japanese and Korean**: text is drawn in Noto Sans CJK, Regular and Bold, the same in the editor, Play, PNG and PDF, and lines break by the rules of the language. The first kana or Hangul you type or paste switch this on. Kanji alone do not say which language it is, so the app asks, unless your browser is set to Japanese or Korean. A document that already has such letters offers to draw them, and undo turns it off.
- **Language of a text**: choose it under "Paragraph", or a default for the project in the fonts dialog. It picks the shapes of the characters both languages share. A text inside a component instance can have its own.
- **Both in one text**: Japanese and Korean can stand in the same layer.
- **A font that does not load**: the editor and Play say so and offer "Try again".
- **Typing**: the text field on the canvas uses the same fonts from the first letter on, and input methods can compose as usual.
- **Export**: HTML, React, Tailwind, the website and the command line take font files along, cut to the letters of your design, with their license.
- **Export notes**: they name every font in the package, and speak of other line breaks only where a browser breaks a line and the editor does not, now also after signs such as "…" and "!".
- **Tidier editor**: a long name of a section is cut in the layer list and in the list of sections instead of covering the rows around it. On a phone, scrolled settings end in one line under the tabs, and the note about missing characters stands clear of the zoom bar.
- **Steady tools**: the notice about storage closes by itself only when the pointer rests. A press on a tool at that moment was lost.
- **Loaded when needed**: a font, about 5 MB, is read only when a document needs it. When you build from source, fetch the fonts first with `node scripts/fonts/fetch-emoji-font.mts`.

A project that uses this needs 0.3.10 or later: older versions refuse to open it and leave the file as it is. Known limits: a letter added to an exported page later takes the viewer's own font; Chinese and vertical text are not supported.

## 0.3.9, pre-alpha, 2026-12-28

- **Color emoji**: emoji in a text are drawn in color, the same in the editor, Play and PNG. The first emoji you type or paste switches this on; a document that already has emoji offers "Draw emoji", and undo turns it off.
- **Whole signs**: an emoji made of several characters is never split by a line break or a style.
- **Export**: HTML, React and Tailwind take the emoji font along, cut to the emoji of your design, with its license.
- **Loaded when needed**: the app reads the font only when a document draws color emoji. When you build from source, fetch it first with `node scripts/fonts/fetch-emoji-font.mts`.
- **Replace missing fonts**: when a project names a typeface it does not have, one dialog lists every such name with the places that use it. Choose a typeface for each and replace them all at once; one undo brings the old ones back.
- **Before you confirm**: it says how many layers change and names the letters the new typeface lacks. Line breaks and text heights can change.
- **Command line and agents**: `layouthero fonts missing` and `layouthero fonts replace`, and the tools `missing_fonts` and `replace_fonts` of `mcp serve`. A replacement by an agent waits for your approval.
- **Amiri and Noto Sans Hebrew in text styles**: choosing one now draws it. A style that holds only such a name says so, and one click repairs it.
- **Deleting a layer and prototype links**: when a deletion leaves links pointing nowhere, it says how many, with a Show button for the first one. The audit warns about a link whose target frame is gone.
- **Refused instance changes in plain words**: why a change cannot be carried over is written in English and Polish, not in the engine's text.
- **Repaired: OTF fonts in the preview of the exported page**: your own OTF font was missing there, and the page said that an image was too large. The downloaded files had the font.

A project that uses color emoji needs 0.3.9 or later: older versions refuse to open it and leave the file as it is. Known limits: an emoji added to an exported page later takes the viewer's own font, and with the current emoji font a family sign shows as its single people.

Replacing fonts: locked layers, also inside a component, and the defaults of component properties are not changed; the dialog names them. Published releases of a library stay as they are.

## 0.3.8, pre-alpha, 2026-12-28

- **Control states**: one axis of a set of variants can name the hover, focus, pressed and disabled looks of a control. Rest is the value of the default variant.
- **Changing a set keeps its states**: renaming or removing a value, or the axis itself, carries the states with it.
- **For agents**: `inspect` shows the states of a set, and the audit warns when a set has states but no focus look.
- **Audit**: a pale disabled look is no contrast error. WCAG asks no contrast of controls that cannot be used.
- **In Preview**: the controls of a frame are real buttons and links in layer order. Hover, pressed and focus draw their looks; a disabled control is out of the tab order and its link is not followed. Redraws of a look are coalesced and cached.
- **In exports**: HTML, React and Tailwind pages react to the pointer, the keys and a disabled state as the design does, with no script for the looks. Copies of a button share their rules.
- **Valid buttons and headings**: exported layers inside them are written as `span`, not as `div` or `p`, which HTML does not allow there. Pages look the same.

Known limit: in Firefox, an exported button does not show its pressed look while Space is held. The browser does not report it.

A project that uses control states needs 0.3.8 or later: older versions refuse to open it and leave the file as it is. Sets made before work as they did.

## 0.3.7, pre-alpha, 2026-12-27

- **Insert component**: a list of pictures you can search, opened with Shift+I or from the tools. Arrows and Enter are enough; Shift+Enter keeps it open. On a phone it fills the screen.
- **Find by your own words**: give a component a description and up to 20 words. The search reads them with the name and the group, and the command list finds the same components.
- **Pictures**: kept until something in them changes, so large libraries stay quick. A published version of the library shows its components.
- **Saved styles** show their description in the lists.
- **Replace with a component**: "Replace with component…" in the layer list, where Enter or a click replaces, or Alt+Enter and Alt+click in the insert list. The instance takes the place of the layer and has the size of the component; a side that fills its container in the component fills it here too.
- **Select all instances** of a component from its details or from an instance, page by page.
- **Delete a component** with everything that holds it: the window lists instances and places that name it, and refuses while another component contains it.
- **Several components at once** from the chosen layers, in one step to undo.
- **See all components**: every component as a card, grouped as in the library, in place of the canvas. Search it the same way as the insert list.
- **Try a component**: change its variant, properties, long text and theme before inserting it. Nothing is stored until you insert it.
- **Repaired: in a narrow window the notes about the canvas make room** while you write a text. They stood under the buttons of the text field.
- **Repaired: a message stands above the tools** also while the strip about storage is shown at the bottom. It covered them.
- **Repaired: a preview opened from a selected frame** said that this frame is the closest to the width of the window. It names the frame and says that the project has no start frame.

A project with a description or search words needs 0.3.7 or later: older versions refuse to open it and leave the file as it is.

## 0.3.6, pre-alpha, 2026-12-27

- **Layers inside**: pick a layer of a component in the inspector of an instance and change its fill, stroke, effects, saved style or picture, or its text with the size, alignment and spacing, including layers of instances inside it. Each change is one step to undo.
- **Color**: a layer without a list of fills has one color field, and it changes in place. A text with a saved style takes its own fill and it is drawn.
- **Instances may change**: on the source, say which parts of each layer instances may change. Turning one off locks it: the section switches off on the instances, a value already there stays, and new values are refused. A component made before 0.3.6 needs "Text size and spacing" turned on there once.
- **Own size**: a width or height you type or drag on an instance stays when the component changes. "Reset size" gives it back.
- **Change once**: instances follow a change of the component's source in the same edit. "Update by hand" keeps the old way.
- **Push to component**: write what you changed on one instance into its component. You see first how many other instances will change.
- **Detach**: several instances at once, or an instance with everything inside it. Both ask first, with the number.
- **Repaired**: an instance pasted into another project keeps what you changed in it, and is no longer refused because of a bound property, a slot or a variable.
- **Repaired, typing**: letters typed into a field right after it appears, or while its panel is drawn again, stay there. In Safari on a busy computer they could go missing.
- **Repaired, Review**: the buttons under "What the AI model will see" keep their place while the list is prepared.
- **Repaired, Safari**: a group of fields with a caption opens at its right height, in Review, Plan, Explore, component sets and other panels. Until now it was one line too high, and what stood below it jumped up later.
- **Repaired, editor**: it stays in its place after "Create component" from the list of layers. Hidden names in a long inspector made the whole editor scroll, and Safari moved it up under the header.
- **Repaired, modes on a phone**: the table of modes shows the mode you just added. Until now it stayed on the one before, as if nothing had happened.
- **Repaired, photos in exports**: the packages of Deliver and the command line write a photo without what the camera put beside it, such as the place, the device and comments. Pixels, color profile and turn stay. The project file keeps the photo as you added it; a photo the camera marked as turned is redrawn upright when you add it, as before.

A project that uses these changes needs 0.3.6 or later: older versions refuse to open it and leave the file as it is. Values set before work as they did.

## 0.3.5, pre-alpha, 2026-12-27

- **Slots**: a component can have several areas that each instance fills with its own layers, drawn inside their frames. Make one from a frame, or wrap layers in one.
- **In an instance**: each slot lists its layers, to add, reorder and remove. An empty slot is outlined on the canvas.
- **Limits**: say how many layers a slot takes and which ones. Narrowing a limit later takes nothing away.
- **Nothing lost**: removing a slot lists what is in it, and another variant takes the content with it or says why it cannot.

A project that uses the new slots needs 0.3.5 or later: older versions refuse to open it and leave the file as it is. Slots made before work as they did.

## 0.3.4, pre-alpha, 2026-12-27

- **Sets of variants**: group components into one set with axes such as type and state. Each variant keeps its own layers, layout and styles.
- **Combine in the editor**: pick components in the library; names like Button/Dark/Hover give the axes, and the frames can be laid out side by side.
- **Edit all variants**: choose a layer in every variant at once, change it, and update the variants in one step.
- **Values follow the variant**: an instance keeps its text and other values when its variant changes. A value the new variant has no place for comes back with the earlier one.
- **For agents**: they can list, make, change and remove sets.
- **Fixed**: a text added to a slot of an instance is as large as its words, or as wide as the column it stands in. Before, it was 120 by 40 px whatever it said.

Known limit: React and Tailwind exports draw the variant in use; they do not turn a set into one component with a prop per axis.

A project with a set needs 0.3.4 or later: older versions refuse to open it and leave the file as it is.

## 0.3.3, pre-alpha, 2026-12-27

- **Detach**: a component inside a detached instance stays an instance of it, with its variant and its values. Before, it lost its component.
- **Detach with slot content**: an instance with its own content in a slot can now be detached. Before, this was refused.
- **Export of instances**: where an instance holds two values for one layer, the exported page now shows the one the canvas shows.
- **Copy and paste**: a pasted copy of an instance keeps its values, also in another project.
- **Component properties**: make a text, yes/no, choice or swap property on a layer of a component, then name, order, remove or detach it. A new name keeps the values, one property can change several layers, and a property can swap a component inside.
- **On an instance**: its properties come first, by name; other changes are folded below. A variant with two values can be a yes/no switch, and a component can show the properties of the parts inside it.

Known limits: React and Tailwind exports do not turn properties into props of a component. A swap property changes a component inside; make an icon a component first to swap it. While a published library release is pinned, the properties of its components are not changed; unpin it first. Other words given to a text on an instance take the look of the whole text: a bold word or a link inside the sentence is not kept, and the field says so before you type.

A project that uses the new kinds of properties needs 0.3.3 or later: older versions refuse to open it and leave the file as it is.

## 0.3.2, pre-alpha, 2026-12-27

- **Modes**: your own modes, such as brand or density, next to light and dark. A page or a frame picks the mode it is seen in.
- **Variants from variables**: a text or on/off variable can choose the variant of an instance.
- **Saved styles**: keep the fills, strokes and effects of a layer under a name. Variables inside a style change with the mode. A style holds every blur of a layer, and gives a text its shadows and blurs too.
- **Export**: HTML switches modes with an attribute, and the variables go out as CSS, TypeScript and design-token JSON.
- **Import**: Tokens Studio files and design-token JSON of other tools. What cannot be read is listed, and you see the changes before they are made.
- **For agents**: they can work with saved styles and modes.
- **Fixed**: a paste pressed right after a copy or a cut waits for it and gives the new copy. In Chrome it could give the layer copied before that, or nothing, the more so in a project with many pictures.
- **Fixed**: "Paste style" gives the style copied last, also when that was in another tab.

A new instance is as large as its component is seen in the mode of the page or frame it is put into. Like every copy it keeps that size when the mode changes later.

Known limit: a mode cannot be overridden on a layer inside a nested instance.

A project that uses any of this needs 0.3.2 or later: older versions refuse to open it and leave the file as it is.

## 0.3.1, pre-alpha, 2026-12-27

- **Order in variables**: collections you can reorder, a description for each variable, and the places it may be used.
- **Design tokens**: collections, descriptions and places go out and come back with them.
- **More kinds of variables**: all the shadows of a layer, a typeface, a font weight and a letter case. Opacity and rotation take number variables.
- **Shadow behind a layer**: "Also behind the layer" works with a shadow variable too; each layer chooses it for itself.
- **Variables on fills, strokes, gradients and shadows**: their colors and the width of a stroke, with an opacity of its own on the layer if you want one.
- **Export**: HTML writes them as CSS variables where CSS can hold them, and says where it writes the value instead.
- **One list of all tokens**: the "Values" section of the library now holds every kind. Search and filter it, open and close collections and groups, and change many tokens at once in one undo step.
- **Eyedropper**: after picking a color it offers the variables with the same or a near color.
- **For agents**: they can bind the colors and widths of fills, strokes and shadows.
- A variable that only a private layer uses on a fill, a gradient stop, a stroke or a shadow is not sent to the assistant, like one such a layer uses on any other field.
- **Fixed**: the list of duplicates in the library says in words that two components look the same but have different properties.
- **Fixed**: while the drawing engine is still loading, the canvas says so and takes no drawing. Until now it was empty, and the outline of a selected layer inside a frame stood in the wrong place.

A project that uses any of this needs 0.3.1 or later: older versions refuse to open it and leave the file as it is.

## 0.3.0, pre-alpha, 2026-12-27

- **Variables: tokens for numbers, texts and on/off values**: they stand next to colors, with light and dark values, in groups you can search in the new "Values" section of the library.
- **Bind them**: to sizes and their limits, gaps, padding and corners, to the properties and the content of a text, and to whether a layer is shown. One layer or many at once; an instance can choose another one. Editing a bound field by hand lets go of the token.
- **Messages**: a circle of references, a wrong kind and removing a token in use say which layers are concerned.
- **Export**: HTML and Tailwind write them as CSS variables where CSS can hold them, and say where they write the value instead.
- **For agents**: a change of a value that a token sets says that it will not show, and how to detach the token.
- **Design tokens**: number, string and boolean tokens are imported and exported.
- **Fixed**: when a page is one frame that clips and stands at the corner of the canvas, what it paints outside itself no longer shows right of and below it on the exported page.
- **Fixed**: `lh-cli apply` no longer drops the sections and export areas of a page, or the column and baseline grids of a frame, from the file it saves.
- **Fixed**: an agent connected over MCP is no longer told of private, confidential or hidden layers or what is inside them; `mcp serve --include-hidden` shows the hidden ones.
- **Exports leave out private and confidential layers** unless you choose to include them (`--include-private` on the command line); the project file always holds everything. The export page lists what is left out, and area pictures and the PDF follow the same choice.
- **Fixed**: pasting an instance into another project is no longer refused when its component has a property bound to a layer, a slot, or a variant that names a variable.
- **Fixed**: an instance pasted into another project keeps what you changed in it. Its changes went missing there, on the first paste and again with "use existing". A change of a layer that the component in that project does not have stays in the file and is not drawn.
- **Fixed**: a layer that an on/off variable hides is kept from the assistant and from agents like any hidden layer, and one that a variable shows is not. `layouthero code` and `layouthero check` follow what is seen too.
- **Fixed**: an instance of a component whose top layer is private or confidential is kept from the assistant, agents and extensions, also when that layer was marked after the instance was placed.
- **Fixed**: a variable that only a private layer of a component has is not sent to the assistant when an instance or a variant puts it there.
- **Fixed**: when one person binds a token and another changes the value it covers, combining the team's versions now asks which to keep instead of hiding the change.
- **Fixed**: a project font that is chosen only through a token can no longer be removed, and copying such layers to another project takes the font along.
- **Fixed**: a token that a published release uses can no longer be deleted, and combining the team's versions no longer keeps a setting or a release that uses a deleted token.
- **Fixed**: a frame with a layout grid or a baseline grid was missing from exported pictures and from Play. The grid itself is still not part of the picture.
- **Assistant**: it replaces only words it was shown whole, and never the words of instances and components. The proposal names the layers it leaves alone.
- **Help** says which version this is, and `layouthero --version` prints it.
- **Pictures**: a picture that lacks a layer that could not be drawn names it, in exports, Play, Review, Deliver, Explore, the library and the list of projects.
- **Pictures at 2x and 3x**: what an instance or a variant sets, and the sizes inside a text, are scaled with the rest.
- **Tokens**: deleting a token keeps the light and the dark value that other tokens took from it. A token that only a variant of a component uses can be deleted too, and the variant keeps its look.
- **Layers**: the row of a hidden layer can be selected and renamed, and what the list says after a change can be read.
- **Exports**: a background blur works in Safari before 18; a path with one of the newer blend modes is no longer missing; a fill blend is reported only where the page differs from the canvas.
- **Components**: an instance of a component with a mask or a boolean shape can be detached; an instance that shows another icon does not take the label of the component's icon.
- **Icons**: an icon swapped in an instance can be given a name for screen readers, in the inspector under the swap. The command line and agents can name an icon layer when they insert or swap it.
- **Text**: a trimmed text in a font of the project no longer jumps when it is opened for writing.
- **Exported texts with a line limit**: the ellipsis stands inside the box, and Safari writes none where nothing is cut. A cut line can end a little earlier than on the canvas: a letter or two, in Safari up to a word.
- **Justified texts with a line limit** are justified on an exported page in Safari too.
- **Review**: the parts below the quality check no longer move away while its first result arrives, so a click does not land beside. At the end of a scrolled page nothing jumps when the notice about storage closes by itself.
- **Fixed**: pasting the same layers again no longer makes one more copy of their tokens each time.
- **Fixed**: a paste that cannot bring a picture along says which layers came without it.
- **Fixed**: when the server of Google Fonts fails, the message says so and asks to try again.
- **Fixed**: Escape in a window opened from a side panel closes the window, not the panel. The question before a token is deleted fits a narrow window. The corner handles stay when a drag ends in Safari. The end of the inspector no longer jumps after every edit.
- **Fixed**: an instance of a component with a mask or a boolean shape inside can be pasted into another project.
- **Fixed**: in the exported code a button or a link without words, also one that shows only a picture, is named with its layer name, and one with words is read by them.
- **Fixed**: the question about unsaved changes says when what changed is outside the layers, for example an export area.
- **Fixed**: the arrow keys move a pinned layer, and no longer say "Moved" for a layer that an auto layout holds in its place.
- **Fixed**: a remark of the export about a layer inside a component leads to the instance on the page and names the layer.
- **Fixed**: in Chrome on Linux a long line is no longer a few pixels longer in the text editor and on an exported page than on the canvas.
- **Fixed**: in Preview on a touch screen, a finger that began to scroll on a link with the trigger **Hover** opened it. There the link now opens with a tap.
- **Fixed**: a line in a text box as wide as its text no longer breaks in two because of a rounding.
- **Fixed**: combining a team's versions no longer deletes a layer that one person moved out of a layer another person deleted.
- **Fixed**: shadows of icons and drawn paths are soft when they have a blur, and inner shadows are drawn. Both were drawn hard or not at all on the canvas and were missing on exported pages.
- **Fixed**: a background blur of an icon or a drawn path keeps to its shape and no longer fills the whole box around it.
- **Fixed**: a component made from a layer that fills its frame is as large as the layer is seen. Its picture in the library was a narrow strip.
- **Fixed**: a number that a field of the look of a layer refuses is answered with the limits of the field, and a refused change of a gradient or a stroke says what to do instead.
- **Fixed**: a picture that finished loading in the moment the canvas moved could stay invisible until the next edit. The file was never affected.

Copies of a component keep their own size. A size token on the component's outermost layer sets the size of new copies and leaves those already placed on a page as they are, as when the component is resized by hand. Give a copy its own token to size it.

Projects from 0.2.7 and older open as before. A project with these variables needs 0.3.0 or later: 0.2.7 and older refuse to open it and leave the file as it is.

## 0.2.7, pre-alpha, 2026-12-26

- **Icons**: the Lucide and Phosphor icon sets come with the program. Search them in the library, insert an icon by a click or by dragging, give it a color and swap it for another without losing its size, also several at once and in components.
- **Weights**: Phosphor icons come in thin, light, regular, bold and filled; the line width of Lucide icons can be set.
- **Exports**: HTML, React and Tailwind write icons as inline SVG and carry the license of the sets they use.
- **Command line and agents**: search, insert and swap icons with `layouthero icons` or the MCP tool `icons`.
- **Fixed**: an export in Firefox could stop without a file, and no longer does.
- **Fixed**: in Safari the properties could stay hidden after a form of the library was closed or left.
- **Fixed**: on Deliver, a button pressed just as the files finished being made could do nothing.
- **Fixed**: a picture used as a fill or a stroke goes along when a project is duplicated, a section is moved to another project or layers are pasted there.
- **Fixed**: find and replace keeps the styles and links of a text when a word occurs in it several times.

Known limits: only Lucide icons can keep their line width when resized, and neither set has drawings made for small sizes. Lucide has no filled icons and no categories. Icon names are in English: the Polish interface also knows a short list of common words, while the command line and agents search English words only. Without a network, only a set or weight that was loaded before can be searched and inserted. An instance can change the drawing and the color of an icon of its component, but not its line width alone. An instance with a swapped icon keeps the label for screen readers of the component's icon, and has no control for it. An icon turned into paths can no longer be swapped, and a click inside a hole of its shape still selects it. Swapping fill and stroke leaves a line icon as it is. `layouthero icons` has no command of its own to recolor an inserted icon. The shadow of an icon follows its drawing with a hard edge and has no inner variant; a background blur blurs what is behind its whole square.

Projects from 0.2.6 and older open as before. A project that uses icons needs 0.2.7 or later: older versions refuse to open it and leave the file as it is.

## 0.2.6, pre-alpha, 2026-12-26

- **Blend modes**: sixteen modes for fills, for text too, and for every kind of layer: shapes, paths, pictures, text, groups, frames and instances. A group, frame or instance mixes with what is below it as one picture.
- **Shadows on text and pictures**: drop and inner shadows follow the letters of a text and the box of a picture.
- **Shadow behind a layer**: a drop shadow can also lie under its box, so a see-through fill shows it.
- **Blur**: blur text and pictures, and give one layer up to four blurs.
- **Progressive blur**: a blur whose strength changes along a line.
- **Several layers**: set the blend mode, a shadow and the first blur of all selected layers at once.
- **Copy style**: shadows, blur and blend mode go along when the copied layer uses one of the new settings.
- **Blur in exports**: layer and background blur are now as strong on an exported page as in Play. Before, they were weaker, also in projects made before; their exported CSS changes with this.
- **Exports**: a stroke or a drop shadow at the top or left edge of an exported page is no longer cut off. A page that is one frame still begins at the frame's edge.
- **Steady view**: the first layer drawn on an empty page stays where you drew it.
- **Clip content off**: no warning that the content is wider or taller than the frame.
- **Stroke width**: a width of three digits shows all of them.

Known limits: letters cast a shadow without spread and cannot blur what is behind them. Paths and vector shapes have no inner shadow, and their drop shadow stays sharp. CSS has no changing blur, so an exported page gets a progressive blur as one blur of the middle strength. On an exported page, see-through letters cast a weaker shadow than in the editor, see-through fills can mix differently, and Safari shows only the top fill where a text mixes a gradient or a picture; the export says so in these cases. A blur can also look somewhat weaker in Safari than in Play. When a page is one frame, an outside stroke or a shadow of that frame shows at the right and bottom of the exported page in a window larger than the frame; Play cuts it on every side. A blend mode that an earlier version kept without drawing it, set from the command line or over MCP, is now drawn.

Projects from 0.2.5 and older open as before. A project that uses these settings needs 0.2.6 or later: older versions refuse to open it and leave the file as it is.

## 0.2.5, pre-alpha, 2026-12-25

- **Strokes on chosen sides**: draw a stroke on the top, right, bottom or left side of a frame, rectangle or image, and fit dashes to the corners.
- **Painted strokes**: a gradient or a picture as the color of a stroke, on every shape.
- **Text and pictures**: gradients and strokes on text, and fills over a picture. Text stays selectable and readable by a screen reader.
- **Clip content**: switch it off on a frame to see what is outside it.
- **Gradient handles**: move the ends, center, radius, angle and color stops of a gradient on the canvas, and reverse or turn it in one click.
- **Color formats**: read and type a color as HEX, RGB, HSL, OKLCH or OKLab.
- **Canvas color**: give a page its own canvas color in the editor.
- **Opacity from the keyboard**: with layers selected, press 1–9 for 10–90% and 0 for 100%, or two digits for an exact value. With nothing selected, 1–4 choose the preview width as before.
- **Swap fill and stroke**: press `Shift+X`.
- **Exports**: a frame that starts above or to the left of the zero point of the canvas is no longer cut off on an exported page.
- **Steady view**: the canvas no longer jumps when the notice under it closes while you are working.
- **Instances**: the count of changes is right when a change was made through a component property.

Known limits: letters take one solid-line outline. CSS has no inside outline for text and no gradient outline, and has room for two strokes of chosen sides on a layer; the export says so where this matters. On an exported page in Firefox, the ellipsis of a painted text with a line limit takes one color of the paint. The stroke of a frame is drawn below the layers inside it. On an exported page, the part of a stroke that lies outside a frame at the top or left edge of the page is cut off.

Projects from 0.2.4 and older open as before. A project that uses one of the new stroke, paint, clipping or canvas color settings needs 0.2.5 or later: older versions refuse to open it and leave the file as it is.

## 0.2.4, pre-alpha, 2026-12-25

- **Lists**: bulleted and numbered lists with levels, your own start number and bullet sign, space between items and hanging bullets. Start one by typing "- " or "1. ". HTML, React and Tailwind exports write real lists.
- **Paragraphs**: space between paragraphs, indent of the first line, justified text, and text at the top, middle or bottom of its box. The canvas, Play and every export draw them.
- **Line limit**: show up to a chosen number of lines and end the rest with an ellipsis. Exports use a CSS line clamp.
- **Wrapping**: balance the lines of a headline, or keep the last two words of a paragraph together so that no word stands alone.
- **Trim to cap height**: the box can end at the capital letters above and at the baseline below, so text lines up with shapes beside it.
- **Forced line breaks**: in a text with paragraph spacing, an indent, a list or another wrapping, Shift+Enter breaks a line without starting a paragraph.
- **Links in Play**: the list of links of a frame also shows and counts the web links written in its texts.
- **Line breaks while typing**: a text being written on the canvas now wraps where it is drawn.
- **Editing styled text**: opening a text that already has styles puts the cursor in it again, so typing no longer picks tools on the canvas.

Known limits: a font of your own is trimmed on the canvas, in PNG, PDF and exports, but not while you type in it. The line limit is not applied while you type. A browser can balance the lines of an exported page a little differently. Text hidden by a line limit stays in the exported HTML, so screen readers still read it. On Linux, Chrome can round the width of each letter, so a long line can be a few pixels longer in the editor and on an exported page than on the canvas. On an exported page in Safari, the ellipsis after a list item can stand a little outside the box, a justified text with a line limit is not justified, and a list that exactly fills its limit still ends with an ellipsis. On an exported page, the ellipsis of a centred or right-aligned text with a line limit can stand a few pixels to the side, in Chrome and Edge just past the box, where the edge of a frame can cut it off. As in earlier versions, a frame that starts above or to the left of the zero point of the canvas is cut off on an exported page: set its X and Y to 0 or more before you export.

Projects from 0.2.3 and older open as before. A project that uses lists or these settings needs 0.2.4 or later.

## 0.2.3, pre-alpha, 2026-12-25

- **Styles inside a sentence**: select letters and give them their own typeface, weight, italic, size, color, underline, strikethrough, letter case, superscript or subscript, and a link. Set the thickness, offset and color of an underline. The canvas, Play and every export draw them.
- **Links**: a link on a part of a text is a real link in Play and in the HTML and React exports. Only web, mail and phone addresses are accepted.
- **Paste**: text pasted inside a layer keeps its basic formatting and safe links. Hold Shift to paste the letters only.
- **Many layers at once**: italic, lines, superscript, subscript, letter case and link for all selected texts. Changing the size, typeface, weight or color of a layer now also changes letters that had their own.
- **Google Fonts**: when GitHub limits downloads for a while, the message says so and no longer blames your connection.

Known limits: italic needs an italic font file in the project; the bundled fonts have none. PNG and PDF have no links. A part of the text of a component instance cannot be styled on its own: do it in the component. Emoji show as empty boxes on the canvas, in PNG and in PDF, as before.

Projects from 0.2.2 and older open as before. A project with styles inside a sentence needs 0.2.3 or later: 0.2.2 and older refuse to open it and leave the file as it is.

## 0.2.2, pre-alpha, 2026-12-25

- **Google Fonts**: find a typeface by name in the dialog of project fonts and add the files you choose. Nothing is asked of any host until you allow downloads. Then only the chosen file is downloaded from raw.githubusercontent.com (GitHub), which sees the address of your computer. The file is kept in the project with its source and license, and nothing is loaded from the network afterwards.
- **A sample first**: "Show sample" writes a line in the chosen files before you add them, with the words of the selected text. Only the files you chose are downloaded, and they are not kept unless you add them.
- **Fonts move with the work**: layers pasted into another project, and a section moved there, take their project fonts along.
- **Text styles**: the samples in the library are written with the font of the style.
- A font file that the browser cannot read gets its own message and is no longer called damaged.

Known limits: the list of families is fixed with each version. A family without a weight axis is drawn at its default weight only. A color font is drawn in one color on the canvas, in PNG and in PDF. Files over 10 MB do not work.

Projects from 0.2.1 and older open as before. A typeface from Google Fonts needs nothing newer than 0.2.1.

## 0.2.1, pre-alpha, 2026-12-24

- **Your own font**: add a TTF or OTF file to a project, in the text section of the inspector or by dropping the file on the window. Use it in text layers and in text styles. The file is saved with the project and travels with every export, together with the license you state.
- **No silent replacement**: a file that is damaged, too large or not allowed to be embedded is refused with the reason. When a font lacks letters that a text uses, or its file is missing, the inspector says so.
- **Arabic, Syriac and N'Ko** stay joined on the canvas, in PNG and in PDF when a text style sets a letter spacing. Older projects with such a text look different: the letters are no longer pulled apart.

Known limits: WOFF, WOFF2, font collections and variable OTF files do not work. A text pasted into another project does not take its font along: add the same file there.

Projects from 0.1.0 and 0.2.0 open as before. A project with a font of its own needs 0.2.1 or later.

## 0.2.0, pre-alpha, 2026-12-24

- **Layer opacity**: any layer, group or component instance can be see-through. A group fades as one picture, so its parts do not show through each other. The canvas and every export draw it, and the design check asks you to judge the contrast of see-through text yourself.
- **Letter spacing of one text**: set it on a layer, without making a text style. A text style that has its own letter spacing still wins.
- **Export**: a project with one page is now `index.html` and `index.css`, so a web server opens it by itself. Before, the name was `document-<id>.html`. A script that looks for the old name needs the new one.
- **English**: messages, warnings and generated names that were still Polish in the English interface, the command line and the MCP server are in English.
- **Keyboard**: a button in Plan, Connections or the width ranges, pressed in the moment the page appears, no longer loses the focus on the way to its field.
- A project from a newer version is refused with the names of the features this version lacks.

Projects from 0.1.0 open as before. A project that uses layer opacity or the letter spacing of a layer needs 0.2.0 or later.

## 0.1.0, pre-alpha, 2026-12-24

The first public version.

- **Editor**: canvas drawn by an own engine (Rust, WebAssembly), auto layout, sizes for screen widths, components with variants and slots, tokens with modes, text styles, pen tool, pictures, blur and shadows, history with versions.
- **Project steps**: Plan, Explore, Design, Review and Deliver on one document.
- **Prototype**: links between screens, transitions and a preview at the size of a device.
- **Export**: responsive HTML and CSS, React, Tailwind, PNG, PDF, tokens and the `.lhproj` file. Each export lists what it could not carry over.
- **Agents**: command line and MCP server. An agent proposes a change, a person approves it in their own terminal.
- **AI**: optional, with a model on your own computer.
- Works offline after the first visit. Interface in English and Polish.

Known limits: no shared editing, no cloud storage, no import of Figma files; tested automatically in Chromium, less in Safari and on phones; a very large page (over 5,000 layers) reacts more slowly.

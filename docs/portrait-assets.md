# Author portrait artwork

Open [Portrait preview](http://127.0.0.1:5173/exhibition/portraits) in a running dev server to check the art at profile, roster, and live matchup sizes. Select M or F in **Portrait pool**. **Randomize layers** draws from that pool and keeps the selected skin, hair, and club colors.

## Required pieces

The M pool is in `assets/defaults/portraits/v1/m`. The F pool is in `assets/defaults/portraits/v1/f`. Civic figures use the pool for their gender and use the clothes and hats in `assets/defaults/portraits/v1/civic`. The neutral league and club marks are `assets/defaults/logos/league.svg` and `club.svg`. Rebuild the app after you edit bundled artwork.

| Piece                               | Required files in a pool                                                                                                      |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Face, eyes, nose, mouth, and jersey | A neutral `1/piece.svg` under each of `faces`, `eyes`, `noses`, `mouths`, and `jerseys`.                                      |
| Neck                                | One shared `necks/1/piece.svg`, aligned with every face and jersey.                                                           |
| Hair                                | A neutral `hair/1/front.svg`. Add `back.svg` in the same numbered folder when hair passes behind the face or shoulders.       |
| Cap, facial hair, and accessories   | Optional `piece.svg` files in numbered folders under `caps`, `facial-hair`, and `accessories`. The preview supplies **None**. |

Copy an existing numbered folder to add a variant. For example, `m/eyes/9/piece.svg` appears as **Variant 9** automatically. Use `src/web/copy/en/portrait-options.json` for M labels and `src/web/copy/en/portrait-options-f.json` for F labels. Keep existing IDs stable so a portrait recipe can still find its pieces.

Put shared caps and jerseys in `assets/defaults/portraits/v1/shared` with their labels in `src/web/copy/en/portrait-options-shared.json`. Both pools load these styles. A piece in a pool takes precedence over a shared piece with the same ID. F uses its own cap and jersey for ID 1.

## Create a template piece

Run `npm run portrait:piece`. Choose M or F, then select a piece type and enter its name. The script copies the first numbered piece in that category into a new numbered folder. It saves caps and jerseys with the shared styles. For other pieces, it saves the art and label in the selected pool. On macOS, it tries to open the new folder in Finder.

## Edit in Inkscape

1. Open a copied piece directly and keep its page size and origin. Import the neutral face into a temporary layer for alignment and remove that layer before saving.
2. Edit paths with the Node tool and use the Fill and Stroke panel for fallback colors. Keep shapes simple and use the XML Editor to check each recolorable shape's `data-fill` or `data-stroke` value after replacing or combining paths.
3. Save as **Plain SVG** and reopen the file to check it. Keep the document's `viewBox="0 0 112 128"`. Reload the preview and pick the new variant. Switch both skin and hair colors and check the result against the neutral face and angular face.

## Generation weights

Add an entry by slot and variant ID in `portraitWeights` when a piece should appear more or less often. An omitted weight is 1 and a weight of 0.5 is half as likely as an ordinary option in that slot. The accessory slot gives **None** the highest weight. Existing saved portraits keep their selected pieces.

## Align and recolor

- Use a transparent SVG with `xmlns="http://www.w3.org/2000/svg"` and `viewBox="0 0 112 128"`. Keep the full artboard, including transparent areas, when exporting from a vector editor.
- Match the neutral face before changing silhouettes. Eye centers sit near **(44, 55)** and **(69, 55)**, the nose tip near **(57, 69)**, and the mouth center near **(56, 78)**. Keep the collar transition near **y = 100–110** and use the same shoulder footprint across uniforms.
- Use simple fills, a shade, and selective outlines. Put fallback colors in `fill` and `stroke` as hex values or `none` so the files open on their own. Add `data-fill` or `data-stroke` with a matching color key to make the renderer apply the selected palette. Basic inline fill, stroke, and opacity styles from Inkscape are supported. Keep paint on the shapes or their groups.
- Use groups, paths, circles, ellipses, rectangles, polygons, polylines, or lines. The renderer accepts basic geometry, transforms, opacity, fill rules, and stroke width, linecap, and linejoin. Convert text, clones, and complex effects to independent paths before saving. Avoid clipping masks, gradients, external references, and embedded images. Check that the background stays transparent and the pieces read at small sizes.
- Use `back.svg` for strands behind the head and `front.svg` for fringe or other strands crossing it. The renderer draws rear hair, clothing, neck, civic outfit accessory, face, eyes, nose, mouth, facial hair, front hair, portrait accessory, and cap in that order. Test F hairstyles with face 1 first. Check the cap, glasses and other face shapes after that. The civilian dress includes a recolorable neck and neckline in its body piece.
- Put civic outfit accessories in `assets/defaults/portraits/v1/civic/accessories` and register their IDs in `src/data/portraits/civilian.ts`. Check the fit with the shared neck and the civilian dress neckline.

| Area                 | Color keys                                               |
| -------------------- | -------------------------------------------------------- |
| Skin                 | `skin`, `skinShade`                                      |
| Hair and facial hair | `hair`, `hairShade`                                      |
| Uniform and cap      | `primary`, `primaryShade`, `secondary`, `secondaryShade` |
| Shared details       | `ink`, `eyeWhite`, `iris`, `glint`                       |

For example, `<path fill="#d39b7b" data-fill="skin" d="…"/>` uses its warm tan fallback in a vector editor and the selected skin tone in the browser.

Reload the dev preview after adding files. A production build bundles the discovered artwork. Try light and deep skin tones, blonde and black hair, and a high-contrast uniform. Check that the independently selectable eyes, nose, and mouth still line up with both face shapes.

## SVG uploads

| Upload                 | Canvas                                                                                                                           | Recoloring                                                                                                                                                                                     |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| League or club logo    | Transparent SVG with a finite, positive `viewBox`. A square canvas is convenient for badges.                                     | Keep authored colors by default. To opt into branding colors, tag individual shapes with `data-fill` or `data-stroke` set to `primary`, `secondary`, `primaryShade`, or `secondaryShade`.      |
| Custom player portrait | One transparent, fully composed SVG using `viewBox="0 0 112 128"`. Use the default neck and shoulders as an alignment reference. | Only tagged cap or jersey shapes inherit club colors. The face, hair, accessories, and untagged uniform details keep their authored colors. A portrait without uniform tags displays as drawn. |

For a custom portrait, wrap recolorable cap or jersey shapes in a group marked `data-uniform="cap"` or `data-uniform="jersey"`. Add the palette tags to individual shapes inside that group and keep literal fallback colors on the shapes. Split a shape if one part should keep its original color. The renderer changes only the tagged paint channel.

Inside the cap group, tag the bill with `data-fill="bill"` or `data-fill="billShade"`. The same keys work with `data-stroke`. These follow the primary color with the Classic cap and the secondary color with the Contrast bill cap.

```svg
<g data-uniform="jersey">
  <path fill="#58615f" data-fill="primary" d="M10 128 Q18 109 40 102 L56 112 L72 102 Q94 109 102 128Z"/>
  <path fill="none" stroke="#e4d6bb" data-stroke="secondary" stroke-width="2" d="M40 102 L56 112 L72 102"/>
</g>
```

In Inkscape, create the group, set its `data-uniform` attribute in the XML Editor, then set the paint tags on the individual shapes. Save as **Plain SVG** and keep art self-contained with basic shapes, groups, and solid paint. Outline text and unlink clones before export.

League and club logos can also use Inkscape SVG. The importer removes editor metadata and unsupported style properties. It keeps supported paint order and dash settings. Check the preview, because removed styles can change the artwork.

The server validates and reconstructs uploads from supported shapes and attributes before serving the artwork. The importer rejects scripts, event attributes, document types, external references, links, and embedded images. Editor metadata can be discarded. Initial limits are 1 MB per SVG and 100 MB for the world, with no pixel-dimension cap. Upload from the league, club, or player editor and save the record to apply the artwork. Admins set the world quota and can enable daily cleanup. Cleanup starts disabled. Each successful daily run deletes only assets flagged on an earlier run and still unused.

## Preview proportions

The preview scales the assembled SVG around bottom center at **(56, 128)**, where the jersey meets the bottom edge. Its width and height sliders are independent, with 100% as the default. Every portrait layer shares the transform, so narrowing the body also narrows the face and cap while preserving their alignment. The frame and logo sizes stay fixed. Keep new parts inside the shared artboard and check them at the width and height extremes, especially wide shoulders and tall caps.

The exhibition sliders are for art review. Layered player portraits use the same transform with restrained height and weight scaling. Width stays at or above 100%, and shorter players have a lower width cap. The league editor controls whether caps appear, with caps enabled by default.

## Published season branding

League and club logo assignments, the league accent, and club colors and uniform styles are captured when a season is published. Edit and preview a club's cap and jersey styles under **Club identity**. Playoff games use that season's artwork. Interleague games use the owning season for each club. An in-place reset keeps those snapshots, and upload cleanup keeps logos referenced by any published season.

Existing seasons from before branding snapshots use neutral logos and colors. Earlier seasons keep each player's jersey selection until a new season publishes a club style. Player portrait selections and the league cap setting stay current across season views.

# Replace the world map

In **Manage**, select an optional SVG when you create a world. The form checks the file and shows a preview. Review the outlined land polygons in the confirmation dialog, then create the world. The map is saved with the world. Existing worlds keep their maps.

Use a self-contained SVG with `viewBox="0 0 960 480"` and one top-level `<g id="land">` or Inkscape layer named `land`. Put polygons or closed straight-line paths in that group. A path can contain separate closed outlines, as in an Inkscape trace. Each outline must be simple, contain at least three distinct points, and contain an integer coordinate inside the view box. Land outside the view box does not accept cities. Generated cities stay at least 5 pixels from each map edge. A map can contain up to 64 outlines with up to 3,000 points each. Do not transform the SVG root, the land group, or land outlines. The file limit is 256 KB.

Other supported shapes can decorate the map, including over land. They do not affect city placement. Use basic shapes, solid colors, and optional transforms; do not use scripts, external references, images, or embedded stylesheets. The importer validates and reconstructs the SVG. Land outlines determine where the application creates and places cities. A decorative lake drawn over land is still available for city placement.

The ignored `examples/world-map.svg` file shows land, decorative islands, mountains, and a lake when it is present in your checkout. Select a city on the map, then use a clear point and **Move city here…** to open its editor with the new coordinates and save.

## Make a map in Inkscape

1. Open **File → Document Properties**. Set the page to 960 by 480 pixels and the view box to `0 0 960 480`.
2. Create a top-level layer named `land`. Do not move, scale, or rotate the layer.
3. Use the Bezier tool in straight-line mode, or trace an image to make closed straight-line outlines. Do not make the outlines cross themselves. Do not transform the land outlines. Curves and holes are not supported for land. Separate islands can share one path.
4. Add other top-level layers for the ocean and decoration. Put the ocean below the land layer. Put mountains, lakes, forests, and other details above it. Use solid colors and basic SVG shapes. Decorative paths can use curves. Do not use images, scripts, external references, filters, or gradients.
5. Save as **Inkscape SVG** to preserve the `land` layer name. In **Manage**, choose **Create world** and select the SVG. Check the preview and confirm that the red outlines follow every landmass before you create the world.

Inkscape can add editor metadata and extra style properties. The importer discards metadata and unsupported style properties. It rejects unsupported land geometry and maps that use references or unsafe content. The confirmation preview shows the reconstructed map. To use Plain SVG instead, set the land group's SVG ID to `land` in the XML editor before saving; a layer label alone may not survive that format.

## Cities and regions

The public map opens city pages with a generated skyline, population, hosting eligibility, scene, demographics, teams, and hometown player cards. The list below the map uses compact rows. Hamlets use smaller markers and reveal their names on hover or keyboard focus.

New empty worlds generate 15–20 Sun-tier cities and 30 smaller settlements once. Existing worlds keep their city IDs and team assignments. The five authored regions and population thresholds live in `src/data/generation/city-regions.ts`. The four classifications are Hamlet (under 10,000; hosting None), Town (10,000+; Moon-tier ready), City (80,000+; Earth-tier ready), and Metropolis (250,000+; Sun-tier ready). Hosting can be overridden without changing population or classification. Set league classifications in league management. The largest 5% of all settlements inherit a broadly mixed locale distribution.

Open **Manage → World** to edit world settings or select a city from the map or compact list. Each city opens its own editor page, with population, host override, weighted scene interests, demographics, and skyline controls. Placement remains on the parent world map; the city editor does not repeat the map. The map’s create and move actions open that same page with the chosen coordinates. Regional defaults can be replaced with explicit weights, including Finnish, Cantonese Hong Kong/Macau, Venezuelan/Colombian Spanish, German, and French specializations. Custom name pool controls and locale previews are hidden for now. These weights feed the origin-first player pipeline for setup, drafts, and replacements.

City banners compose three deterministic SVG slots: back, mid, and front. Metropolises use buildings in all slots; cities combine mid-height buildings with mountains or plains; towns and hamlets mix village/cottage clusters with forests, fields, shoreline, and mountains. Extend `src/data/generation/city-landscapes.ts` to add combinations. Metropolises with all supported demographics and no group above 25% show “100% People from all over” publicly, while the editor retains the full demographics weights.

Cities have no timezones. New calendars snapshot the host timezone; existing published schedules retain their saved values. The old untouched default world name becomes **First World**; custom world names are preserved. Public map breadcrumbs use **World map**.

The city skyline editor previews the banner live and lets you choose Back, Mid, and Front layers independently. Disable **Use automatic skyline** to save a custom combination; enable it to restore the population-based design. Saved choices appear on public city pages and survive reloads. Demographics and scene inputs display at most four decimal places.

Each layer has two selectable variants. Automatic recipes choose variants within the settlement's population classification; custom combinations remain saved. Mountains have unequal ridge heights, widths, and slopes, with a second rounded-ridge option. Automatically controlled fields visibly appear disabled.

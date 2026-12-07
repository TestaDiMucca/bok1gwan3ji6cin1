# Replace the world map

Prepare an SVG with `viewBox="0 0 960 480"` and one `<g id="land">` containing plain `<polygon points="x,y …">` elements. Use one simple polygon per landmass with at least three distinct vertices, finite coordinates inside the view box, and enough interior for integer coordinates. Water is the background. Omit holes, paths, transforms, references, assets, styles, and scripts.

Copy the polygon coordinates into [the shared map geometry](../src/shared/helpers/world-map.ts) and add a migration that calls [the city relocation helper](../src/server/storage/world/relocate-world-cities.ts). Rebuild and restart. Cities still on land keep their coordinates. Other cities move to land and retain their IDs and club associations.

In **Edit world**, select a city, choose **Choose placement**, click a point on land, and save. You can also enter the coordinates directly.

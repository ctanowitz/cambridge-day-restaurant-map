// map.js — Cambridge Day restaurant map
document.addEventListener('DOMContentLoaded', async () => {
  const pymChild = new pym.Child();

  const CAMBRIDGE_CENTER = [-71.1097, 42.3736];

  // Each article's cuisine was extracted independently by an LLM with no
  // canonical list, so the raw text has ~300+ near-duplicate variants
  // ("American", "American Diner", "American comfort food", ...). This
  // clusters them into a browsable set of categories for the filter dropdown
  // only -- the raw, more specific text (e.g. "Hunan Chinese", "Japanese
  // Ramen") is kept untouched for display and search. Category names and
  // boundaries are drawn from Google's Places API "Food and Drink" place
  // types (Table A: https://developers.google.com/maps/documentation/places/web-service/place-types),
  // the closest thing to a standard cuisine taxonomy, merged down from its
  // ~190 entries to a size that fits a dropdown and matches what's actually
  // in this dataset. Checked in order -- first match wins -- so a specific
  // cuisine beats a generic format word (e.g. "Thai Bakery/Cafe" -> Thai,
  // not Bakery).
  const CUISINE_RULES = [
    [/\bthai\b/, 'Thai'],
    [/\bvietnam/, 'Vietnamese'],
    [/\bkorea/, 'Korean'],
    [/\bjapan/, 'Japanese'],
    [/\b(sichuan|szechuan|hunan|shaanxi|taiwan|dim sum|chinese|chinatown|hong kong)/, 'Chinese'],
    [/\b(indian|himalay|nepali|bangladesh|pakistan|afghan|sri lankan)/, 'Indian & South Asian'],
    [/\b(italian|tuscan|neapolitan|sicilian)/, 'Italian'],
    [/\b(mexic|tex-mex|salvadoran)/, 'Mexican'],
    [/\bcuban/, 'Cuban'],
    [/\b(caribbean|jamaican|creole|haitian)/, 'Caribbean'],
    [/\b(brazil|peruvian|venezuela|latin american|empanada|rotisserie chicken)/, 'Latin American'],
    [/\b(french|cr[eê]pe)/, 'French'],
    [/\b(spanish|tapas)/, 'Spanish'],
    [/\bportugu/, 'Portuguese'],
    [/\bgreek/, 'Greek'],
    [/\b(mediterran|lebanes|turkish|israeli|egyptian|palestinian|jordanian|persian|middle eastern)/, 'Mediterranean & Middle Eastern'],
    [/\b(barbecue|bbq)/, 'Barbecue'],
    [/\b(southern|cajun|soul food|new orleans)/, 'Southern & Cajun'],
    [/\bpizza/, 'Pizza'],
    [/\bburger/, 'Burgers'],
    [/\b(seafood|oyster|raw bar)/, 'Seafood'],
    [/\b(sandwich|sub|deli|grilled cheese)/, 'Sandwiches & Delis'],
    [/\bbagel/, 'Bakery & Bagels'],
    [/\b(bakery|patisserie|babka|pie)/, 'Bakery & Bagels'],
    [/\b(ice cream|gelato|frozen yogurt|soft serve|mochi)/, 'Ice Cream & Frozen Treats'],
    [/\b(doughnut|cookie|dessert|chocolate|confection|candy|cake)/, 'Desserts & Sweets'],
    [/\b(coffee|cafe|caf[eé]|tea house|boba|juice|smoothie|a[cç]a[ií])/, 'Cafe & Coffee'],
    [/\b(bar|pub|tavern|brewery|distillery|wine|cocktail|dive bar|beer)/, 'Bars & Pubs'],
    [/\b(vegan|vegetarian)/, 'Vegetarian & Vegan'],
    [/\b(grocery|market|bodega|supply|supplies|supermarket|produce|farm stand)/, 'Grocery & Specialty Shop'],
    [/\b(american|new american|new england|diner|gastropub|comfort food|tavern|farm-to-table|eclectic|hawaiian)/, 'American'],
    [/\b(fusion|asian|pan-asian|global|multi-cuisine|coastal global|international)/, 'Asian Fusion / Global'],
  ];

  function cuisineCategory(raw) {
    if (!raw) return null;
    const s = raw.toLowerCase();
    for (const [pattern, category] of CUISINE_RULES) {
      if (pattern.test(s)) return category;
    }
    return 'Other';
  }

  const [restaurantsResp, neighborhoodsResp] = await Promise.all([
    fetch('data/restaurants.json'),
    fetch('data/neighborhoods.geojson'),
  ]);
  const rawRows = await restaurantsResp.json();
  const neighborhoodFeatures = (await neighborhoodsResp.json()).features;

  // Cambridge's 13 official CDD-designated neighborhoods, from the city's own
  // open GIS data (public domain): see
  // https://github.com/cambridgegis/cambridgegis_data/tree/main/Boundary/CDD_Neighborhoods
  // Point-in-polygon test (ray casting) so every restaurant can be tagged
  // with which one it falls in -- restaurants outside all 13 (e.g. in
  // Somerville or Boston, which Cambridge Day also covers) get no neighborhood.
  function pointInRing(x, y, ring) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i];
      const [xj, yj] = ring[j];
      const intersect = (yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi;
      if (intersect) inside = !inside;
    }
    return inside;
  }

  function pointInPolygonGeometry(x, y, geometry) {
    if (geometry.type === 'Polygon') {
      const [exterior, ...holes] = geometry.coordinates;
      if (!pointInRing(x, y, exterior)) return false;
      return !holes.some(hole => pointInRing(x, y, hole));
    }
    if (geometry.type === 'MultiPolygon') {
      return geometry.coordinates.some(poly => pointInPolygonGeometry(x, y, { type: 'Polygon', coordinates: poly }));
    }
    return false;
  }

  // Cities outside Cambridge that Cambridge Day's coverage also reaches --
  // there's no boundary polygon for these (unlike Cambridge's own 13
  // neighborhoods above), so they're read off the restaurant's own address
  // text instead of a point-in-polygon test.
  const OTHER_CITIES = ['Somerville', 'Boston', 'Arlington', 'Medford'];
  // Boston neighborhoods that get folded into "Boston" rather than listed
  // separately in the dropdown.
  const CITY_ALIASES = { Allston: 'Boston', Brighton: 'Boston' };
  const matchNames = [...OTHER_CITIES, ...Object.keys(CITY_ALIASES)];
  const otherCityRe = new RegExp(',\\s*(' + matchNames.join('|') + ')\\b', 'i');

  function findNeighborhood(lng, lat, address) {
    const feature = neighborhoodFeatures.find(f => pointInPolygonGeometry(lng, lat, f.geometry));
    if (feature) return feature.properties.NAME;
    const m = address ? otherCityRe.exec(address) : null;
    if (!m) return null;
    const matched = matchNames.find(c => c.toLowerCase() === m[1].toLowerCase());
    return CITY_ALIASES[matched] || matched;
  }

  // Bounding box of a Polygon/MultiPolygon geometry, for zooming to it.
  function geometryBounds(geometry) {
    let minLng = Infinity, minLat = Infinity, maxLng = -Infinity, maxLat = -Infinity;
    const visitRing = (ring) => {
      for (const [lng, lat] of ring) {
        if (lng < minLng) minLng = lng;
        if (lng > maxLng) maxLng = lng;
        if (lat < minLat) minLat = lat;
        if (lat > maxLat) maxLat = lat;
      }
    };
    const polygons = geometry.type === 'MultiPolygon' ? geometry.coordinates : [geometry.coordinates];
    for (const polygon of polygons) {
      for (const ring of polygon) visitRing(ring);
    }
    return [[minLng, minLat], [maxLng, maxLat]];
  }

  // The exported data has one row per (restaurant, article) mention -- the
  // same restaurant can appear many times across different articles written
  // over the years. Collapse those rows into one entity per restaurant
  // (matched by name), each holding every article about it, newest first.
  // NOTE: this matches by exact name text, so occasional inconsistent
  // spellings of the same real restaurant across articles (e.g. "Chocho's"
  // vs "Cho Cho's") won't be merged -- a data-cleaning problem, not a
  // mapping one.
  function buildRestaurantEntities(rows) {
    const byName = new Map();
    for (const r of rows) {
      const key = r.name.trim().toLowerCase();
      let entity = byName.get(key);
      if (!entity) {
        entity = { name: r.name, address: null, cuisine: null, lat: r.lat, lng: r.lng, articles: [] };
        byName.set(key, entity);
      }
      if (!entity.address && r.address) entity.address = r.address;
      if (!entity.cuisine && r.cuisine) entity.cuisine = r.cuisine;
      entity.articles.push({ date: r.date, title: r.title, excerpt: r.excerpt, url: r.url, image: r.image });
    }
    for (const entity of byName.values()) {
      entity.articles.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    }
    return [...byName.values()];
  }

  const allEntities = buildRestaurantEntities(rawRows);
  allEntities.forEach((entity, i) => {
    entity._id = i;
    entity.neighborhood = findNeighborhood(entity.lng, entity.lat, entity.address);
    entity.cuisineCategory = cuisineCategory(entity.cuisine);
  });
  // Newest-published first, by each restaurant's most recent article.
  allEntities.sort((a, b) => (b.articles[0].date || '').localeCompare(a.articles[0].date || ''));

  const neighborhoodSelect = document.getElementById('neighborhood-filter');
  const neighborhoodNames = [...neighborhoodFeatures.map(f => f.properties.NAME)].sort();
  const cambridgeGroup = document.createElement('optgroup');
  cambridgeGroup.label = 'Cambridge neighborhoods';
  for (const n of neighborhoodNames) {
    const opt = document.createElement('option');
    opt.value = n;
    opt.textContent = n;
    cambridgeGroup.appendChild(opt);
  }
  neighborhoodSelect.appendChild(cambridgeGroup);

  const otherCitiesGroup = document.createElement('optgroup');
  otherCitiesGroup.label = 'Other cities';
  for (const n of [...OTHER_CITIES].sort()) {
    const opt = document.createElement('option');
    opt.value = n;
    opt.textContent = n;
    otherCitiesGroup.appendChild(opt);
  }
  neighborhoodSelect.appendChild(otherCitiesGroup);

  const cuisineSelect = document.getElementById('cuisine-filter');
  const cuisineCategories = [...new Set(allEntities.map(e => e.cuisineCategory).filter(Boolean))].sort((a, b) => {
    if (a === 'Other') return 1;
    if (b === 'Other') return -1;
    return a.localeCompare(b);
  });
  for (const c of cuisineCategories) {
    const opt = document.createElement('option');
    opt.value = c;
    opt.textContent = c;
    cuisineSelect.appendChild(opt);
  }

  // Multiple distinct restaurants often share one exact address (food
  // courts, malls) -- points at an identical coordinate can never be split
  // apart by MapLibre's clustering no matter the zoom, so one "location"
  // becomes one map feature, carrying every restaurant entity at that spot.
  // `currentGroups` is the lookup from a feature's groupIndex back to its
  // full list of restaurant entities (kept out of the GeoJSON itself, which
  // only needs simple property values).
  let currentGroups = [];

  function toGeoJSON(entities) {
    const byLocation = new Map();
    for (const entity of entities) {
      const key = `${entity.lat.toFixed(5)},${entity.lng.toFixed(5)}`;
      if (!byLocation.has(key)) byLocation.set(key, []);
      byLocation.get(key).push(entity);
    }
    currentGroups = [...byLocation.values()];

    return {
      type: 'FeatureCollection',
      features: currentGroups.map((group, groupIndex) => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [group[0].lng, group[0].lat] },
        properties: { groupIndex, count: group.length, name: group[0].name },
      })),
    };
  }

  const map = new maplibregl.Map({
    container: 'map',
    style: 'https://tiles.openfreemap.org/styles/liberty',
    center: CAMBRIDGE_CENTER,
    zoom: 12.5,
  });

  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');

  let popup = null;

  map.on('load', () => {
    // Highlighting the selected neighborhood's boundary -- filter starts
    // matching nothing (no neighborhood picked yet); applyFilters() below
    // updates it to the chosen NAME.
    map.addSource('neighborhoods', {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: neighborhoodFeatures },
    });
    map.addLayer({
      id: 'neighborhood-highlight-fill',
      type: 'fill',
      source: 'neighborhoods',
      filter: ['==', ['get', 'NAME'], ''],
      paint: { 'fill-color': '#efbe25', 'fill-opacity': 0.08 },
    });
    map.addLayer({
      id: 'neighborhood-highlight-outline',
      type: 'line',
      source: 'neighborhoods',
      filter: ['==', ['get', 'NAME'], ''],
      paint: { 'line-color': '#9a6b00', 'line-width': 2 },
    });

    map.addSource('restaurants', {
      type: 'geojson',
      data: toGeoJSON(allEntities),
      cluster: true,
      clusterMaxZoom: 15,
      clusterRadius: 45,
    });

    map.addLayer({
      id: 'clusters',
      type: 'circle',
      source: 'restaurants',
      filter: ['has', 'point_count'],
      paint: {
        'circle-color': [
          'step', ['get', 'point_count'],
          '#6ea8fe', 10,
          '#4785f4', 30,
          '#1a56db',
        ],
        'circle-radius': [
          'step', ['get', 'point_count'],
          15, 10,
          20, 30,
          26,
        ],
        'circle-stroke-width': 2,
        'circle-stroke-color': '#fff',
      },
    });

    map.addLayer({
      id: 'cluster-count',
      type: 'symbol',
      source: 'restaurants',
      filter: ['has', 'point_count'],
      layout: {
        'text-field': '{point_count_abbreviated}',
        'text-font': ['Noto Sans Bold'],
        'text-size': 12,
      },
      paint: { 'text-color': '#fff' },
    });

    map.addLayer({
      id: 'unclustered-point',
      type: 'circle',
      source: 'restaurants',
      filter: ['!', ['has', 'point_count']],
      paint: {
        'circle-color': '#efbe25',
        'circle-radius': ['step', ['get', 'count'], 7, 2, 9, 5, 11, 15, 14],
        'circle-stroke-width': 2,
        'circle-stroke-color': '#fff',
      },
    });

    map.addLayer({
      id: 'unclustered-point-count',
      type: 'symbol',
      source: 'restaurants',
      filter: ['all', ['!', ['has', 'point_count']], ['>', ['get', 'count'], 1]],
      layout: {
        'text-field': '{count}',
        'text-font': ['Noto Sans Bold'],
        'text-size': 11,
      },
      paint: { 'text-color': '#4a3800' },
    });

    map.on('click', 'clusters', (e) => {
      const features = map.queryRenderedFeatures(e.point, { layers: ['clusters'] });
      if (!features.length) return;
      // A fixed zoom step computed synchronously, rather than asking the
      // clustering engine for the exact "this cluster just broke apart" zoom
      // level (GeoJSONSource#getClusterExpansionZoom) -- that call requires a
      // round trip to a background worker, and in some environments its
      // callback never resolves (no error, just silence), leaving clicks
      // dead with no fallback. This way a click always does something.
      map.easeTo({
        center: features[0].geometry.coordinates,
        zoom: Math.min(map.getZoom() + 2, 18),
      });
    });

    map.on('click', 'unclustered-point', (e) => {
      const group = currentGroups[e.features[0].properties.groupIndex];
      showGroupPopup(group, e.features[0].geometry.coordinates);
    });

    map.on('mouseenter', 'clusters', () => { map.getCanvas().style.cursor = 'pointer'; });
    map.on('mouseleave', 'clusters', () => { map.getCanvas().style.cursor = ''; });
    map.on('mouseenter', 'unclustered-point', () => { map.getCanvas().style.cursor = 'pointer'; });
    map.on('mouseleave', 'unclustered-point', () => { map.getCanvas().style.cursor = ''; });

    renderList(allEntities);
    setTimeout(() => pymChild.sendHeight(), 300);
  });

  function entityHtml(entity) {
    const articlesHtml = entity.articles.map(a => `
      <div class="popup-article">
        ${a.image ? `<img class="popup-article-image" src="${a.image}" alt="" loading="lazy">` : ''}
        ${a.title
          ? `<a class="popup-article-title" href="${a.url}" target="_blank" rel="noopener">${escapeHtml(a.title)}</a>`
          : (a.url ? `<a class="popup-link" href="${a.url}" target="_blank" rel="noopener">Read the article →</a>` : '')}
        ${a.date ? `<div class="popup-article-date">${escapeHtml(formatDate(a.date))}</div>` : ''}
        ${a.excerpt ? `<p class="popup-excerpt">${escapeHtml(a.excerpt)}</p>` : ''}
      </div>
    `).join('');
    return `
      <div class="popup-name">${escapeHtml(entity.name)}</div>
      ${entity.cuisine ? `<div class="popup-cuisine">${escapeHtml(entity.cuisine)}</div>` : ''}
      ${entity.address ? `<div class="popup-address">${escapeHtml(entity.address)}</div>` : ''}
      ${entity.neighborhood ? `<div class="popup-neighborhood">${escapeHtml(entity.neighborhood)}</div>` : ''}
      ${entity.articles.length > 1 ? `<div class="popup-article-count">${entity.articles.length} articles, newest first</div>` : ''}
      ${articlesHtml}
    `;
  }

  // Shows every distinct restaurant at one location in a single (scrollable,
  // if several) popup -- see the `currentGroups` comment above for why a map
  // point can represent more than one restaurant.
  function showGroupPopup(group, coordinates) {
    if (popup) popup.remove();
    const el = document.createElement('div');
    if (group.length > 1) {
      el.innerHTML = `<div class="popup-group-count">${group.length} restaurants at this spot</div>` +
        group.map(entity => `<div class="popup-group-entry">${entityHtml(entity)}</div>`).join('');
    } else {
      el.innerHTML = entityHtml(group[0]);
    }
    popup = new maplibregl.Popup({ closeButton: true, maxWidth: '280px' })
      .setLngLat(coordinates)
      .setDOMContent(el)
      .addTo(map);
  }

  // Displays an ISO date ("2022-09-22") as "September 22, 2022". The stored/sorted
  // value stays ISO everywhere else -- only formatted here, at render time. Built
  // from the split components in local time rather than `new Date(iso)`, which
  // parses a bare date as UTC midnight and can render as the previous day in US
  // timezones.
  function formatDate(iso) {
    if (!iso) return '';
    const [y, m, d] = iso.split('-').map(Number);
    if (!y || !m || !d) return iso;
    return new Date(y, m - 1, d).toLocaleDateString('en-US', {
      year: 'numeric', month: 'long', day: 'numeric',
    });
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));
  }

  function renderList(entities) {
    const list = document.getElementById('story-list');

    list.innerHTML = '';
    const frag = document.createDocumentFragment();
    // Cap the rendered list for performance; the map always reflects the full filtered set.
    const toRender = entities.slice(0, 300);
    for (const entity of toRender) {
      const newest = entity.articles[0];
      const li = document.createElement('li');
      li.dataset.id = entity._id;
      const meta = [entity.cuisine, entity.neighborhood, formatDate(newest.date)].filter(Boolean).join(' · ');
      const articleCount = entity.articles.length > 1 ? ` · ${entity.articles.length} articles` : '';
      li.innerHTML = `
        <div class="story-row">
          ${newest.image ? `<img class="story-thumb" src="${newest.image}" alt="" loading="lazy">` : ''}
          <div class="story-text">
            <p class="story-name">${escapeHtml(entity.name)}</p>
            <p class="story-meta">${meta}${articleCount}</p>
            ${newest.title ? `<p class="story-headline">${escapeHtml(newest.title)}</p>` : ''}
            ${newest.excerpt ? `<p class="story-excerpt">${escapeHtml(newest.excerpt)}</p>` : ''}
          </div>
        </div>
      `;
      li.addEventListener('click', () => {
        map.flyTo({ center: [entity.lng, entity.lat], zoom: 16 });
        // Show just the restaurant that was clicked in the list, not every
        // other one that happens to share its location -- the searcher
        // already knows which one they're after.
        showGroupPopup([entity], [entity.lng, entity.lat]);
      });
      frag.appendChild(li);
    }
    list.appendChild(frag);
    if (entities.length > toRender.length) {
      const note = document.createElement('li');
      note.className = 'story-note';
      note.textContent = `+ ${entities.length - toRender.length} more -- refine your search to narrow the list.`;
      list.appendChild(note);
    }
  }

  function applyFilters() {
    const q = document.getElementById('search').value.trim().toLowerCase();
    const neighborhood = neighborhoodSelect.value;
    const cuisine = cuisineSelect.value;

    // A search term always searches every restaurant regardless of the
    // neighborhood/cuisine filters -- so searching while zoomed into one
    // neighborhood still finds a match anywhere else in the city. Those
    // filters only narrow things down when the search box is empty.
    const filtered = allEntities.filter((entity) => {
      if (!q) {
        return (!neighborhood || entity.neighborhood === neighborhood) && (!cuisine || entity.cuisineCategory === cuisine);
      }
      return (
        (entity.name && entity.name.toLowerCase().includes(q)) ||
        (entity.cuisine && entity.cuisine.toLowerCase().includes(q)) ||
        (entity.address && entity.address.toLowerCase().includes(q))
      );
    });

    if (map.getSource('restaurants')) {
      map.getSource('restaurants').setData(toGeoJSON(filtered));
    }
    highlightNeighborhood(neighborhood);
    renderList(filtered);
    pymChild.sendHeight();
  }

  // Outlines the chosen neighborhood and zooms to it; clearing the filter
  // (empty value) removes the outline and returns to the full-city view.
  function highlightNeighborhood(name) {
    if (!map.getLayer('neighborhood-highlight-outline')) return;
    const filterExpr = ['==', ['get', 'NAME'], name || ''];
    map.setFilter('neighborhood-highlight-fill', filterExpr);
    map.setFilter('neighborhood-highlight-outline', filterExpr);

    if (name) {
      const feature = neighborhoodFeatures.find(f => f.properties.NAME === name);
      if (feature) {
        map.fitBounds(geometryBounds(feature.geometry), { padding: 40 });
      } else {
        // One of OTHER_CITIES -- no boundary polygon, so fit to its restaurants instead.
        const points = allEntities.filter(e => e.neighborhood === name).map(e => [e.lng, e.lat]);
        if (points.length) {
          const lngs = points.map(p => p[0]);
          const lats = points.map(p => p[1]);
          map.fitBounds(
            [[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]],
            { padding: 60, maxZoom: 15 }
          );
        }
      }
    } else {
      map.easeTo({ center: CAMBRIDGE_CENTER, zoom: 12.5 });
    }
  }

  document.getElementById('search').addEventListener('input', debounce(applyFilters, 150));
  neighborhoodSelect.addEventListener('change', applyFilters);
  cuisineSelect.addEventListener('change', applyFilters);

  function debounce(fn, ms) {
    let t;
    return (...args) => {
      clearTimeout(t);
      t = setTimeout(() => fn(...args), ms);
    };
  }

  window.addEventListener('resize', () => {
    map.resize();
    pymChild.sendHeight();
  });
});

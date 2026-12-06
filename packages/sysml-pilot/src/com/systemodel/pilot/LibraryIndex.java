/*
 * Systemodel — look up standard library elements by @id.
 *
 * Commits contain only the project's own elements; their references into the
 * standard library (ISQ, SI, ScalarValues, ...) carry the library elements'
 * own ids, which the pilot derives from their names, so they are the same in
 * every pilot process. This index answers those ids with a summary (metaclass,
 * names, qualified name) so API clients can resolve them.
 *
 * Built lazily from the resources loaded with the library (never from user
 * resources). Implicit library elements can appear later, when a user model
 * first uses them, so a miss rebuilds the index, at most once per REBUILD_MS.
 * Not thread-safe: callers hold PilotServer's parse lock.
 */
package com.systemodel.pilot;

import java.util.HashMap;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

import org.eclipse.emf.ecore.EObject;
import org.eclipse.emf.ecore.resource.Resource;
import org.omg.sysml.lang.sysml.Element;

final class LibraryIndex {

	private static final long REBUILD_MS = 30_000;

	private final List<Resource> resources;
	private Map<String, Element> byId;
	private long builtAt;

	LibraryIndex(List<Resource> libraryResources) {
		this.resources = List.copyOf(libraryResources);
	}

	/** The library element with this id, or null. */
	Element find(String id) {
		String key = id.toLowerCase(Locale.ROOT);
		if (byId == null) build();
		Element e = byId.get(key);
		if (e == null && System.currentTimeMillis() - builtAt > REBUILD_MS) {
			build();
			e = byId.get(key);
		}
		return e;
	}

	int size() {
		if (byId == null) build();
		return byId.size();
	}

	private void build() {
		Map<String, Element> m = new HashMap<>();
		for (Resource r : resources) {
			for (Iterator<EObject> it = r.getAllContents(); it.hasNext();) {
				if (it.next() instanceof Element e) {
					String id = e.getElementId();
					if (id != null) m.putIfAbsent(id.toLowerCase(Locale.ROOT), e);
				}
			}
		}
		byId = m;
		builtAt = System.currentTimeMillis();
	}

	/** API-shaped summary: the identifying and naming properties of an Element. */
	static Map<String, Object> summary(Element e) {
		Map<String, Object> o = new LinkedHashMap<>();
		o.put("@id", e.getElementId());
		o.put("@type", e.eClass().getName());
		o.put("elementId", e.getElementId());
		o.put("declaredName", e.getDeclaredName());
		o.put("declaredShortName", e.getDeclaredShortName());
		o.put("name", safe(e::getName));
		o.put("shortName", safe(e::getShortName));
		o.put("qualifiedName", safe(e::getQualifiedName));
		o.put("isLibraryElement", true);
		return o;
	}

	private static String safe(java.util.function.Supplier<String> s) {
		try {
			return s.get();
		} catch (RuntimeException ex) {
			return null;
		}
	}
}

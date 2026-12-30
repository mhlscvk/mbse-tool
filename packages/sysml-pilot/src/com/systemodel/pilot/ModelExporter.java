/*
 * Systemodel — parse a project's files with the SysML v2 Pilot and stream the
 * elements as Systems Modeling API JSON, with stable ids (see StableIds).
 *
 * Uses the pilot unmodified: SysMLInteractive for parsing/validation and the
 * pilot's own JsonElementProcessingFacade.createApiModelElement for the JSON
 * shape (the same serialization %publish / %export use).
 */
package com.systemodel.pilot;

import java.io.IOException;
import java.lang.reflect.Field;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.IdentityHashMap;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;

import org.eclipse.emf.ecore.EObject;
import org.eclipse.emf.ecore.EcorePackage;
import org.eclipse.emf.ecore.resource.Resource;
import org.eclipse.xtext.naming.QualifiedName;
import org.eclipse.xtext.nodemodel.INode;
import org.eclipse.xtext.nodemodel.util.NodeModelUtils;
import org.eclipse.xtext.resource.XtextResource;
import org.eclipse.xtext.resource.impl.ResourceDescriptionsData;
import org.eclipse.xtext.util.CancelIndicator;
import org.eclipse.xtext.validation.CheckMode;
import org.eclipse.xtext.validation.IResourceValidator;
import org.eclipse.xtext.validation.Issue;
import org.omg.sysml.interactive.SysMLInteractive;
import org.omg.sysml.io.SysMLUtil;
import org.omg.sysml.lang.sysml.Element;
import org.omg.sysml.lang.sysml.Feature;
import org.omg.sysml.lang.sysml.FeatureValue;
import org.omg.sysml.lang.sysml.MetadataUsage;
import org.omg.sysml.lang.sysml.Relationship;
import org.omg.sysml.lang.sysml.Type;
import org.omg.sysml.util.ElementUtil;
import org.omg.sysml.util.traversal.facade.impl.JsonElementProcessingFacade;

import com.google.gson.Gson;
import com.google.gson.stream.JsonWriter;

final class ModelExporter {

	record InputFile(String name, String content) {}

	/** Pilot serializer with derived properties, exposed per element. */
	static final class Serializer extends JsonElementProcessingFacade {
		Serializer() {
			setIsIncludeDerived(true);
		}

		Map<String, Object> toApi(Element e) {
			return createApiModelElement(e);
		}
	}

	/**
	 * True for a comment/doc owned directly by a file's root namespace (e.g. a header
	 * block comment before the package), or anything it owns. It annotates the file,
	 * which is not exported, so it would otherwise surface as an extra unnamed root.
	 */
	static boolean inFileLevelComment(Element e) {
		for (Element x = e; x != null; x = StableIds.parentOf(x)) {
			Element p = StableIds.parentOf(x);
			if (p != null && p.eContainer() == null) return x instanceof org.omg.sysml.lang.sysml.AnnotatingElement;
		}
		return false;
	}

	/** Keys removed from top-level elements so they become roots (no owner). */
	private static final List<String> OWNER_KEYS =
			List.of("owningRelationship", "owningMembership", "owningNamespace", "owner");

	private final SysMLInteractive si;
	private final Gson gson = new Gson();

	ModelExporter(SysMLInteractive si) {
		this.si = si;
	}

	/**
	 * Parse, validate, assign ids, and write the result as one JSON object:
	 * {pilotVersion, idScheme, status, files:[], issues:[], warnings:[], roots:[], elements:[]}.
	 * With issuesOnly: parse and validate only, and write
	 * {pilotVersion, idScheme, status, files:[], issues:[]} (no ids, no elements).
	 * With locate (a set of element ids): assign ids as for the full export, then write
	 * {pilotVersion, idScheme, status, files:[], issues:[], locations:[]} instead of the
	 * elements (see {@link #writeLocation}).
	 */
	void run(UUID projectNamespace, List<InputFile> files, JsonWriter out, String pilotVersion, boolean issuesOnly)
			throws IOException {
		run(projectNamespace, files, out, pilotVersion, issuesOnly, null);
	}

	/**
	 * The engineering view of the files (see {@link ViewExporter}), with the parse verdict
	 * ({status, files, issues}) next to it. Same parse, validation and ids as {@link #run},
	 * but no element JSON is serialized and no derived-property warm-up is needed:
	 * implicit elements are not part of the view, and ids do not depend on them.
	 */
	Map<String, Object> view(UUID projectNamespace, List<InputFile> files, String pilotVersion, String projectId,
			String commitId) {
		Map<Resource, InputFile> resources = new LinkedHashMap<>();
		Map<InputFile, List<Map<String, Object>>> issuesByFile = new LinkedHashMap<>();
		Map<InputFile, String> fileStatus = new LinkedHashMap<>();
		try {
			prepare(files, false, resources, issuesByFile, fileStatus);
			Map<Element, String> rootNames = new IdentityHashMap<>();
			for (Map.Entry<Resource, InputFile> en : resources.entrySet()) {
				for (EObject o : en.getKey().getContents()) {
					if (o instanceof Element root) rootNames.put(root, en.getValue().name());
				}
			}
			Map<Element, String> ids = new StableIds(projectNamespace, new HashSet<>(resources.keySet()), rootNames)
					.assign(collect(resources.keySet()));
			Set<Resource> usable = new LinkedHashSet<>();
			for (Map.Entry<Resource, InputFile> en : resources.entrySet()) {
				if ("ok".equals(fileStatus.get(en.getValue()))) usable.add(en.getKey());
			}
			Map<String, Object> view = new ViewExporter(resources, ids).build(projectId, commitId, pilotVersion, usable);
			putVerdict(view, files, fileStatus, issuesByFile);
			return view;
		} finally {
			cleanup(resources.keySet());
		}
	}

	/** Names and references of the files (see {@link ReferenceIndex}), with the parse verdict next to them. */
	Map<String, Object> references(List<InputFile> files, String pilotVersion) {
		Map<Resource, InputFile> resources = new LinkedHashMap<>();
		Map<InputFile, List<Map<String, Object>>> issuesByFile = new LinkedHashMap<>();
		Map<InputFile, String> fileStatus = new LinkedHashMap<>();
		try {
			prepare(files, true, resources, issuesByFile, fileStatus);
			Map<String, Object> out = ReferenceIndex.build(resources);
			out.put("pilotVersion", pilotVersion);
			putVerdict(out, files, fileStatus, issuesByFile);
			return out;
		} finally {
			cleanup(resources.keySet());
		}
	}

	/** Adds {status, files, issues}. */
	private static void putVerdict(Map<String, Object> view, List<InputFile> files, Map<InputFile, String> fileStatus,
			Map<InputFile, List<Map<String, Object>>> issuesByFile) {
		long okFiles = fileStatus.values().stream().filter("ok"::equals).count();
		view.put("status", okFiles == files.size() ? "ok" : okFiles == 0 ? "failed" : "partial");
		List<Map<String, Object>> fl = new ArrayList<>();
		for (InputFile f : files) {
			Map<String, Object> fm = new LinkedHashMap<>();
			fm.put("name", f.name());
			fm.put("status", fileStatus.getOrDefault(f, "failed"));
			fl.add(fm);
		}
		view.put("files", fl);
		List<Map<String, Object>> issues = new ArrayList<>();
		for (Map.Entry<InputFile, List<Map<String, Object>>> en : issuesByFile.entrySet()) {
			for (Map<String, Object> i : en.getValue()) {
				Map<String, Object> withFile = new LinkedHashMap<>();
				withFile.put("file", en.getKey().name());
				withFile.putAll(i);
				issues.add(withFile);
			}
		}
		view.put("issues", issues);
	}

	void run(UUID projectNamespace, List<InputFile> files, JsonWriter out, String pilotVersion, boolean issuesOnly,
			Set<String> locate) throws IOException {
		Map<Resource, InputFile> resources = new LinkedHashMap<>();
		Map<InputFile, List<Map<String, Object>>> issuesByFile = new LinkedHashMap<>();
		Map<InputFile, String> fileStatus = new LinkedHashMap<>();
		try {
			prepare(files, issuesOnly, resources, issuesByFile, fileStatus);

			if (issuesOnly) {
				writeHeader(out, pilotVersion, files, fileStatus, issuesByFile);
				out.endObject();
				return;
			}

			// 3. Collect elements; warm up derived properties once so lazily
			//    created implicit elements exist before ids are assigned.
			Set<Resource> userResources = new HashSet<>(resources.keySet());
			Map<Element, String> rootNames = new IdentityHashMap<>();
			for (Map.Entry<Resource, InputFile> en : resources.entrySet()) {
				for (EObject o : en.getKey().getContents()) {
					if (o instanceof Element root) rootNames.put(root, en.getValue().name());
				}
			}
			Serializer serializer = new Serializer();
			for (Element e : collect(resources.keySet())) {
				try { serializer.toApi(e); } catch (RuntimeException ignored) { /* reported in pass 2 */ }
			}

			List<Element> all = collect(resources.keySet());
			StableIds stable = new StableIds(projectNamespace, userResources, rootNames);
			Map<Element, String> ids = stable.assign(all);
			for (Map.Entry<Element, String> en : ids.entrySet()) {
				ElementUtil.setElementIdOf(en.getKey(), en.getValue());
			}

			if (locate != null) {
				writeHeader(out, pilotVersion, files, fileStatus, issuesByFile);
				out.name("locations").beginArray();
				for (Map.Entry<Element, String> en : ids.entrySet()) {
					if (!locate.contains(en.getValue())) continue;
					InputFile f = resources.get(en.getKey().eResource());
					if (f == null || !"ok".equals(fileStatus.get(f))) continue; // as in the export: failed files are left out
					writeLocation(out, en.getValue(), en.getKey(), f);
				}
				out.endArray();
				out.endObject();
				return;
			}

			// 4. Write.
			writeHeader(out, pilotVersion, files, fileStatus, issuesByFile);

			out.name("warnings").beginArray();
			for (String w : stable.warnings()) out.value(w);
			out.endArray();

			List<String> roots = new ArrayList<>();
			out.name("elements").beginArray();
			for (Element e : all) {
				InputFile f = resources.get(e.eResource());
				if (f == null || !"ok".equals(fileStatus.get(f))) continue; // failed files are left out
				if (e.eContainer() == null) continue;                          // file-level root namespace
				if (inFileLevelComment(e)) continue;                          // /* header */ outside any package
				Element parent = StableIds.parentOf(e);
				boolean ownedByFileRoot = parent != null && parent.eContainer() == null;
				if (ownedByFileRoot && e instanceof org.omg.sysml.lang.sysml.Relationship
						&& !(e instanceof org.omg.sysml.lang.sysml.Feature)) {
					continue; // memberships/imports of the file namespace
				}
				Map<String, Object> json;
				try {
					json = serializer.toApi(e);
				} catch (RuntimeException ex) {
					continue;
				}
				if (ownedByFileRoot) {
					OWNER_KEYS.forEach(json::remove);
					roots.add(ids.get(e));
				}
				gson.toJson(json, Map.class, out);
			}
			out.endArray();

			out.name("roots").beginArray();
			for (String r : roots) out.value(r);
			out.endArray();
			out.endObject();
		} finally {
			cleanup(resources.keySet());
		}
	}

	/**
	 * Steps 1 and 2 of an export: parse and index every file, validate, and (unless issuesOnly)
	 * transform to add implicit elements. Fills resources, issuesByFile and fileStatus.
	 */
	void prepare(List<InputFile> files, boolean issuesOnly, Map<Resource, InputFile> resources,
			Map<InputFile, List<Map<String, Object>>> issuesByFile, Map<InputFile, String> fileStatus) {
		{
			// 1. Parse every file and index it before validating any, so imports
			//    between files resolve regardless of order.
			Set<org.eclipse.emf.common.util.URI> requestUris = new HashSet<>();
			Set<Resource> clashing = new HashSet<>();
			for (InputFile f : files) {
				issuesByFile.put(f, new ArrayList<>());
				try {
					si.next(SysMLInteractive.SYSML_EXTENSION);
					si.parse(f.content());
					Resource r = si.getResource();
					requestUris.add(r.getURI());
					// A file whose top-level name is a standard library package's (a copy
					// of a library file, or `package Connections`) would replace that
					// package in the shared index, and removing it afterwards drops the
					// library's entry: every later request then mis-resolves Parts,
					// Allocations, … until a restart. Such a file is neither indexed nor
					// validated; it is reported as failed.
					Element clash = libraryNameClash(r, requestUris);
					if (clash != null) {
						String name = clash.getDeclaredName();
						var node = org.eclipse.xtext.nodemodel.util.NodeModelUtils.getNode(clash);
						issuesByFile.get(f).add(issue("error", node == null ? 1 : node.getStartLine(), 1,
								isPlainImport(r, node, f.content())
										? "'" + name + "' is a standard library package imported without visibility. SysML v2 needs"
												+ " it on every import: write `private import " + name + "::*;` (or `public import`)."
										: "'" + name + "' is the name of a standard library package; the SysML Pilot does not load"
												+ " a model element with that name. Rename it."));
						fileStatus.put(f, "failed");
						clashing.add(r);
						resources.put(r, f);
						continue;
					}
					// A file with syntax errors is not added to the shared index: its
					// error-recovered parse can export names that collide with library
					// packages (e.g. "ScalarValues" from a broken `import ScalarValues::*;`),
					// and removing it from the index afterwards then drops the library's
					// entry too, so every later request fails to resolve the library until
					// the pilot restarts. It is still validated and its issues reported;
					// only sibling files cannot import from it (they fail anyway).
					if (r.getErrors().isEmpty()) si.addResourceToIndex(r);
					resources.put(r, f);
				} catch (Exception ex) {
					issuesByFile.get(f).add(issue("error", 0, 0, "Parse failed: " + ex.getMessage()));
					fileStatus.put(f, "failed");
				}
			}

			// 2. Validate and transform (adds implicit elements).
			for (Map.Entry<Resource, InputFile> en : resources.entrySet()) {
				Resource r = en.getKey();
				InputFile f = en.getValue();
				if (clashing.contains(r)) continue; // reported as failed in step 1
				boolean hasError = false;
				try {
					IResourceValidator validator = ((XtextResource) r).getResourceServiceProvider().getResourceValidator();
					for (Issue i : validator.validate(r, CheckMode.ALL, CancelIndicator.NullImpl)) {
						String sev = switch (i.getSeverity()) {
							case ERROR -> "error";
							case WARNING -> "warning";
							default -> "info";
						};
						if ("error".equals(sev)) hasError = true;
						Map<String, Object> issue = issue(sev,
								i.getLineNumber() == null ? 0 : i.getLineNumber(),
								i.getColumn() == null ? 0 : i.getColumn(),
								i.getMessage());
						if (i.getLineNumberEnd() != null && i.getColumnEnd() != null) {
							issue.put("endLine", i.getLineNumberEnd());
							issue.put("endColumn", i.getColumnEnd());
						}
						issuesByFile.get(f).add(issue);
					}
					if (!issuesOnly) ElementUtil.transformAll(r, true);
				} catch (Exception ex) {
					hasError = true;
					issuesByFile.get(f).add(issue("error", 0, 0, "Validation failed: " + ex));
				}
				fileStatus.put(f, hasError ? "failed" : "ok");
			}
		}
	}

	/**
	 * Where an element is in its file's text, for edits that must leave the rest of the
	 * file untouched: {id, file, type, start, end, metadataDefinition?, features:[{name,
	 * start, end, valueStart?, valueEnd?}]}. Offsets are character offsets (UTF-16 code
	 * units, as in the request's content), end exclusive, without surrounding hidden
	 * tokens (whitespace, comments). features: the element's owned features with a
	 * value (`name = value`), value* the range of the value expression.
	 */
	private void writeLocation(JsonWriter out, String id, Element e, InputFile f) throws IOException {
		INode node = NodeModelUtils.getNode(e);
		if (node == null) return;
		out.beginObject();
		out.name("id").value(id);
		out.name("file").value(f.name());
		out.name("type").value(e.eClass().getName());
		out.name("start").value(node.getOffset());
		out.name("end").value(node.getEndOffset());
		if (e instanceof MetadataUsage mu && mu.getMetadataDefinition() != null) {
			out.name("metadataDefinition").value(mu.getMetadataDefinition().getQualifiedName());
		}
		out.name("features").beginArray();
		if (e instanceof Type t) {
			for (Feature feature : t.getOwnedFeature()) {
				INode fn = NodeModelUtils.getNode(feature);
				if (fn == null || feature.getName() == null) continue;
				out.beginObject();
				out.name("name").value(feature.getName());
				out.name("start").value(fn.getOffset());
				out.name("end").value(fn.getEndOffset());
				for (Relationship r : feature.getOwnedRelationship()) {
					if (r instanceof FeatureValue fv && fv.getValue() != null) {
						INode vn = NodeModelUtils.getNode(fv.getValue());
						if (vn != null) {
							out.name("valueStart").value(vn.getOffset());
							out.name("valueEnd").value(vn.getEndOffset());
						}
						break;
					}
				}
				out.endObject();
			}
		}
		out.endArray();
		out.endObject();
	}

	/** Opens the result object and writes pilotVersion, idScheme, status, files and issues. */
	private void writeHeader(JsonWriter out, String pilotVersion, List<InputFile> files,
			Map<InputFile, String> fileStatus, Map<InputFile, List<Map<String, Object>>> issuesByFile) throws IOException {
		long okFiles = fileStatus.values().stream().filter("ok"::equals).count();
		String status = okFiles == files.size() ? "ok" : okFiles == 0 ? "failed" : "partial";

		out.beginObject();
		out.name("pilotVersion").value(pilotVersion);
		out.name("idScheme").value(StableIds.SCHEME);
		out.name("status").value(status);

		out.name("files").beginArray();
		for (InputFile f : files) {
			out.beginObject();
			out.name("name").value(f.name());
			out.name("status").value(fileStatus.getOrDefault(f, "failed"));
			out.endObject();
		}
		out.endArray();

		out.name("issues").beginArray();
		for (Map.Entry<InputFile, List<Map<String, Object>>> en : issuesByFile.entrySet()) {
			for (Map<String, Object> i : en.getValue()) {
				Map<String, Object> withFile = new LinkedHashMap<>();
				withFile.put("file", en.getKey().name());
				withFile.putAll(i);
				gson.toJson(withFile, Map.class, out);
			}
		}
		out.endArray();
	}

	private static List<Element> collect(Set<Resource> resources) {
		List<Element> out = new ArrayList<>();
		for (Resource r : resources) {
			for (Iterator<EObject> it = r.getAllContents(); it.hasNext();) {
				EObject o = it.next();
				if (o instanceof Element e) out.add(e);
			}
		}
		return out;
	}

	private static Map<String, Object> issue(String severity, int line, int column, String message) {
		Map<String, Object> m = new LinkedHashMap<>();
		m.put("severity", severity);
		m.put("line", line);
		m.put("column", column);
		m.put("message", message);
		return m;
	}

	/** Remove this request's resources from the resource set and the index. */
	private void cleanup(Set<Resource> resources) {
		ResourceDescriptionsData index = indexOf(si);
		for (Resource r : new ArrayList<>(resources)) {
			try {
				if (index != null) index.removeDescription(r.getURI());
				si.getInputResources().remove(r);
				r.unload();
				si.getResourceSet().getResources().remove(r);
			} catch (RuntimeException ignored) {
				// best effort; PM2 max_memory_restart is the backstop
			}
		}
	}

	/**
	 * Canary: the standard library is still visible in the shared index. If a
	 * request ever damages the index again, every later parse would report
	 * the library as unresolved; PilotServer restarts the process instead.
	 */
	static boolean libraryIntact(SysMLInteractive si) {
		ResourceDescriptionsData index = indexOf(si);
		if (index == null) return true; // cannot check
		for (String pkg : CANARY_PACKAGES) {
			if (!index.getExportedObjects(EcorePackage.Literals.EOBJECT, QualifiedName.create(pkg), false)
					.iterator().hasNext()) return false;
		}
		return true;
	}

	/** Library packages the canary checks: the base types every model depends on. */
	static final List<String> CANARY_PACKAGES = List.of(
			"ScalarValues", "Base", "Occurrences", "Items", "Parts", "Ports", "Connections", "Interfaces",
			"Allocations", "Actions", "States", "Requirements", "Views", "ISQ", "SI");

	/**
	 * The first top-level element of {@code r} whose name is exported by a resource
	 * outside this request (i.e. by the standard library), or null.
	 */
	private Element libraryNameClash(Resource r, Set<org.eclipse.emf.common.util.URI> requestUris) {
		ResourceDescriptionsData index = indexOf(si);
		if (index == null) return null;
		for (EObject root : r.getContents()) {
			if (!(root instanceof org.omg.sysml.lang.sysml.Namespace ns)) continue;
			for (Element member : ns.getOwnedMember()) {
				String name = member.getDeclaredName();
				if (name == null || name.isEmpty()) continue;
				for (var d : index.getExportedObjects(EcorePackage.Literals.EOBJECT, QualifiedName.create(name), false)) {
					if (!requestUris.contains(d.getEObjectURI().trimFragment())) return member;
				}
			}
		}
		return null;
	}

	private static final Pattern IMPORT_START = Pattern.compile("import\\b.*", Pattern.DOTALL);
	private static final Pattern AFTER_IMPORT = Pattern.compile(".*\\bimport(\\s+all)?\\s*", Pattern.DOTALL);

	/**
	 * Whether the clashing element is what error recovery made of `import X::*;` (no visibility is a
	 * syntax error), not something the user named X.
	 */
	private static boolean isPlainImport(Resource r, org.eclipse.xtext.nodemodel.INode node, String content) {
		if (node == null || r.getErrors().isEmpty()) return false;
		int at = Math.min(node.getOffset(), content.length());
		return IMPORT_START.matcher(content.substring(at)).matches()
				|| AFTER_IMPORT.matcher(content.substring(0, at)).matches();
	}

	private static ResourceDescriptionsData indexOf(SysMLInteractive si) {
		try {
			Field f = SysMLUtil.class.getDeclaredField("index");
			f.setAccessible(true);
			return (ResourceDescriptionsData) f.get(si);
		} catch (ReflectiveOperationException ex) {
			return null;
		}
	}
}

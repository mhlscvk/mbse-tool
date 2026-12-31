/*
 * Systemodel: where every name of a model is declared and where it is referred to
 * (`/parse` with `references: true`), for tools that rename or remove an element.
 *
 * Positions are character offsets into the content as sent. Elements are numbered in the order they
 * are written (files in request order), so a change that only replaces names keeps every number: the
 * same references must then lead to the same numbers.
 */
package com.systemodel.pilot;

import java.util.ArrayList;
import java.util.IdentityHashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import org.eclipse.emf.ecore.EObject;
import org.eclipse.emf.ecore.resource.Resource;
import org.eclipse.xtext.CrossReference;
import org.eclipse.xtext.nodemodel.ILeafNode;
import org.eclipse.xtext.nodemodel.INode;
import org.eclipse.xtext.nodemodel.util.NodeModelUtils;
import org.eclipse.xtext.resource.EObjectAtOffsetHelper;
import org.eclipse.xtext.resource.XtextResource;
import org.omg.sysml.lang.sysml.Element;
import org.omg.sysml.lang.sysml.Feature;
import org.omg.sysml.lang.sysml.Membership;
import org.omg.sysml.lang.sysml.SysMLPackage;

final class ReferenceIndex {

	private static final EObjectAtOffsetHelper HELPER = new EObjectAtOffsetHelper();

	private final Map<Element, Integer> numbers = new IdentityHashMap<>();
	private final List<Element> order = new ArrayList<>();
	private final Map<Element, String> fileOf = new IdentityHashMap<>();

	/** {elements: [...], references: [...]} of the files, which are parsed and linked. */
	static Map<String, Object> build(Map<Resource, ModelExporter.InputFile> resources) {
		return new ReferenceIndex().read(resources);
	}

	private Map<String, Object> read(Map<Resource, ModelExporter.InputFile> resources) {
		for (Map.Entry<Resource, ModelExporter.InputFile> en : resources.entrySet()) {
			INode root = rootOf(en.getKey());
			if (root == null) continue;
			for (INode n : root.getAsTreeIterable()) {
				if (n.hasDirectSemanticElement() && n.getSemanticElement() instanceof Element e && !numbers.containsKey(e)) {
					numbers.put(e, order.size());
					order.add(e);
					fileOf.put(e, en.getValue().name());
				}
			}
		}
		List<Map<String, Object>> elements = new ArrayList<>(), references = new ArrayList<>();
		for (Element e : order) {
			Map<String, Object> m = element(e);
			if (m != null) elements.add(m);
		}
		for (Map.Entry<Resource, ModelExporter.InputFile> en : resources.entrySet()) {
			INode root = rootOf(en.getKey());
			if (root == null) continue;
			for (INode n : root.getAsTreeIterable()) {
				if (n.getGrammarElement() instanceof CrossReference) references.add(reference(n, en.getValue().name()));
			}
		}
		Map<String, Object> out = new LinkedHashMap<>();
		out.put("elements", elements);
		out.put("references", references);
		return out;
	}

	private static INode rootOf(Resource r) {
		return r instanceof XtextResource x && x.getParseResult() != null ? x.getParseResult().getRootNode() : null;
	}

	/** An element with a name: its own, or (`namedBy`) the one a redefinition or reference takes from another. */
	private Map<String, Object> element(Element e) {
		Integer namedBy = null;
		if (e.getDeclaredName() == null && e.getDeclaredShortName() == null) {
			Element source = namingSource(e);
			namedBy = source == null ? null : numbers.get(source);
			if (namedBy == null) return null;
		}
		Map<String, Object> m = new LinkedHashMap<>();
		m.put("n", numbers.get(e));
		m.put("file", fileOf.get(e));
		m.put("kind", e.eClass().getName());
		m.put("name", e.getDeclaredName());
		m.put("shortName", e.getDeclaredShortName());
		Element owner = e.getOwner();
		m.put("owner", owner == null ? null : numbers.get(owner));
		if (namedBy != null) m.put("namedBy", namedBy);
		INode node = NodeModelUtils.getNode(e);
		m.put("start", node.getOffset());
		m.put("end", node.getEndOffset());
		List<INode> name = NodeModelUtils.findNodesForFeature(e, SysMLPackage.eINSTANCE.getElement_DeclaredName());
		if (!name.isEmpty()) {
			m.put("nameStart", name.get(0).getOffset());
			m.put("nameEnd", name.get(0).getEndOffset());
		}
		return m;
	}

	private static Element namingSource(Element e) {
		Element x = e;
		for (int i = 0; i < 50 && x instanceof Feature f && x.getDeclaredName() == null; i++) {
			Element next = f.namingFeature();
			if (next == null || next == x) return null;
			x = next;
		}
		return x == e || x.getDeclaredName() == null ? null : x;
	}

	private static String unquoted(String name) {
		return name.length() > 1 && name.startsWith("'") ? name.substring(1, name.length() - 1) : name;
	}

	/** One reference as written: each name of it (`A::B::c` has three) with its place and what it leads to (null: not known). */
	private Map<String, Object> reference(INode n, String file) {
		List<Map<String, Object>> names = new ArrayList<>();
		List<ILeafNode> leaves = new ArrayList<>();
		for (ILeafNode l : n.getLeafNodes()) if (!l.isHidden() && !"::".equals(l.getText()) && !"$".equals(l.getText())) leaves.add(l);
		EObject target;
		try {
			target = HELPER.getCrossReferencedElement(n);
		} catch (RuntimeException ex) {
			target = null;
		}
		Element to = target instanceof Membership ms && ms.getMemberElement() != null ? ms.getMemberElement()
				: target instanceof Element x ? x : null;
		if (to != null && to.eIsProxy()) to = null;
		for (int i = leaves.size() - 1; i >= 0; i--) {
			ILeafNode l = leaves.get(i);
			Map<String, Object> m = new LinkedHashMap<>();
			m.put("start", l.getOffset());
			m.put("end", l.getEndOffset());
			m.put("to", to == null ? null : numbers.get(to));
			if (to != null && !numbers.containsKey(to)) m.put("library", String.valueOf(to.getQualifiedName()));
			names.add(0, m);
			// The name before leads to the owner, when it has that name; else (import, alias) it is not said.
			Element owner = to == null || i == 0 ? null : to.getOwningNamespace();
			String before = i == 0 ? null : unquoted(leaves.get(i - 1).getText());
			to = owner != null && (before.equals(owner.getName()) || before.equals(owner.getShortName())) ? owner : null;
		}
		Map<String, Object> out = new LinkedHashMap<>();
		out.put("file", file);
		out.put("names", names);
		return out;
	}
}

/*
 * Systemodel — stable element identifiers for SysML v2 API commits.
 *
 * The pilot gives user-model elements random UUIDs on every parse. This class
 * replaces them with UUIDv5(projectNamespace, "1|" + naturalKey), so the same
 * element keeps its @id across commits (idScheme 1).
 *
 *  - Named elements: metaclass + qualified name (path()).
 *  - Unnamed elements: owner key + a natural key where one exists
 *      MetadataUsage        -> "@" + metadata definition
 *      SatisfyRequirement   -> satisfied requirement + satisfying feature
 *      Connector/Allocation -> related features (feature chains spelled out)
 *      feature chain        -> chained feature names
 *      redefining feature   -> redefined features
 *      FeatureValue value   -> "value"
 *      Membership           -> key of the owned member
 *      other relationships  -> metaclass + source/target references
 *    and the position among same-metaclass unnamed siblings only as a last resort.
 *  - Collisions (two elements with the same key) are disambiguated by order and
 *    reported, so a commit never contains a duplicate @id.
 *
 * Renaming, moving to another package and changing the metaclass produce new ids.
 */
package com.systemodel.pilot;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.IdentityHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;

import org.eclipse.emf.ecore.resource.Resource;
import org.omg.sysml.lang.sysml.Connector;
import org.omg.sysml.lang.sysml.Element;
import org.omg.sysml.lang.sysml.Feature;
import org.omg.sysml.lang.sysml.FeatureValue;
import org.omg.sysml.lang.sysml.Membership;
import org.omg.sysml.lang.sysml.MetadataFeature;
import org.omg.sysml.lang.sysml.OwningMembership;
import org.omg.sysml.lang.sysml.Relationship;
import org.omg.sysml.lang.sysml.ResultExpressionMembership;
import org.omg.sysml.lang.sysml.SatisfyRequirementUsage;

final class StableIds {

	static final int SCHEME = 1;

	private final UUID namespace;
	private final Set<Resource> userResources;
	private final Map<Element, String> rootNames;
	private final Map<Element, String> keys = new IdentityHashMap<>();
	private final Set<Element> inProgress = Collections.newSetFromMap(new IdentityHashMap<>());
	private final List<String> warnings = new ArrayList<>();

	/**
	 * @param namespace      project namespace UUID (computed by api-server)
	 * @param userResources  resources holding the project's files (everything else is library)
	 * @param rootNames      root Namespace of each file -> file name
	 */
	StableIds(UUID namespace, Set<Resource> userResources, Map<Element, String> rootNames) {
		this.namespace = namespace;
		this.userResources = userResources;
		this.rootNames = rootNames;
	}

	List<String> warnings() {
		return warnings;
	}

	/** Assign ids to all given elements (deterministic order). Returns element -> id. */
	Map<Element, String> assign(List<Element> elements) {
		Map<String, Integer> seen = new HashMap<>();
		Map<Element, String> ids = new IdentityHashMap<>();
		for (Element e : elements) {
			String key = key(e);
			Integer n = seen.merge(key, 1, Integer::sum);
			if (n > 1) {
				warnings.add("Duplicate identity key for " + e.eClass().getName() + " '" + describe(e)
						+ "': occurrence " + n + " disambiguated by position");
				key = key + "#dup" + n;
			}
			String id = uuid5(namespace, SCHEME + "|" + key).toString();
			ids.put(e, id);
		}
		return ids;
	}

	// ── Keys ────────────────────────────────────────────────────────────────

	String key(Element e) {
		String k = keys.get(e);
		if (k != null) return k;
		if (!inProgress.add(e)) return "cycle:" + e.eClass().getName();
		try {
			k = compute(e);
		} finally {
			inProgress.remove(e);
		}
		keys.put(e, k);
		return k;
	}

	private String compute(Element e) {
		String mc = e.eClass().getName();
		if (e.eContainer() == null) {
			return "file:" + rootNames.getOrDefault(e, "?");
		}

		String name = e.getDeclaredName();
		String shortName = e.getDeclaredShortName();
		if (name != null || shortName != null) {
			String qn = name != null ? e.getQualifiedName() : null;
			if (qn != null) return "N:" + mc + ":" + qn;
			Element parent = parentOf(e);
			return (parent == null ? "orphan" : key(parent)) + "/N:" + mc + ":"
					+ (name != null ? name : "<" + shortName + ">");
		}

		// Relationships that are not features (memberships, typings, specializations, ...)
		if (e instanceof Relationship r && !(e instanceof Feature)) {
			if (r instanceof OwningMembership om && om.getOwnedMemberElement() != null) {
				return "M:" + mc + ">" + key(om.getOwnedMemberElement());
			}
			Element parent = parentOf(e);
			String base = parent == null ? "orphan" : key(parent);
			if (r instanceof Membership m) {
				return base + "/" + mc + ":" + m.getMemberName() + ">" + ref(m.getMemberElement());
			}
			List<String> sources = r.getSource().stream()
					.filter(s -> s != parent).map(this::ref).collect(Collectors.toList());
			List<String> targets = r.getTarget().stream().map(this::ref).collect(Collectors.toList());
			String local = mc + ":" + String.join(",", sources) + "->" + String.join(",", targets);
			return base + "/" + local;
		}

		Element parent = parentOf(e);
		String base = parent == null ? "orphan" : key(parent);
		String local = naturalKey(e, mc);
		if (local == null) {
			return base + "/" + mc + "#" + position(e);
		}
		return base + "/" + local;
	}

	/** Natural key of an unnamed, non-relationship element (or null). */
	private String naturalKey(Element e, String mc) {
		if (e instanceof MetadataFeature mf) {
			return "@" + ref(mf.getMetaclass());
		}
		if (e instanceof SatisfyRequirementUsage s) {
			return mc + ":" + ref(s.getSatisfiedRequirement()) + "|by:" + featureText(s.getSatisfyingFeature());
		}
		if (e instanceof Connector c) {
			return mc + ":" + c.getRelatedFeature().stream().map(this::featureText).collect(Collectors.joining(","));
		}
		if (e instanceof Feature f && !f.getChainingFeature().isEmpty()) {
			return "chain:" + featureText(f);
		}
		if (e.getOwningRelationship() instanceof FeatureValue) {
			return "value";
		}
		if (e.getOwningRelationship() instanceof ResultExpressionMembership) {
			return "result";
		}
		if (e instanceof Feature f && !f.getOwnedRedefinition().isEmpty()) {
			return mc + ":redef:" + f.getOwnedRedefinition().stream()
					.map(r -> ref(r.getRedefinedFeature())).collect(Collectors.joining(","));
		}
		return null;
	}


	/** Parent used for keys: the owning element, or the owning relationship if it has no owner. */
	static Element parentOf(Element e) {
		if (e instanceof Relationship r && !(e instanceof Feature)) {
			if (r.getOwningRelatedElement() != null) return r.getOwningRelatedElement();
			if (r.getOwningRelationship() != null) {
				Relationship or = r.getOwningRelationship();
				return or.getOwningRelatedElement() != null ? or.getOwningRelatedElement() : or;
			}
			return null;
		}
		Relationship or = e.getOwningRelationship();
		if (or == null) return null;
		return or.getOwningRelatedElement() != null ? or.getOwningRelatedElement() : or;
	}

	/** Position among unnamed siblings of the same metaclass under the same parent. */
	private int position(Element e) {
		Element parent = parentOf(e);
		if (parent == null) return 0;
		List<Element> siblings = new ArrayList<>();
		if (parent instanceof Relationship pr && !(parent instanceof Feature)) {
			siblings.addAll(pr.getOwnedRelatedElement());
		} else {
			for (Relationship r : parent.getOwnedRelationship()) {
				siblings.addAll(r.getOwnedRelatedElement());
			}
		}
		int i = 0;
		for (Element s : siblings) {
			if (s == e) return i;
			if (s.eClass() == e.eClass() && s.getDeclaredName() == null && s.getDeclaredShortName() == null) i++;
		}
		return i;
	}

	/** Reference to another element inside a key. */
	String ref(Element t) {
		if (t == null) return "null";
		if (t.eIsProxy()) return "unresolved";
		if (t.eResource() == null || !userResources.contains(t.eResource())) {
			return "lib:" + t.getElementId();
		}
		String qn = t.getDeclaredName() != null ? t.getQualifiedName() : null;
		if (qn != null) return "N:" + t.eClass().getName() + ":" + qn;
		return key(t);
	}

	/** A feature as written in the model: chains as a.b.c, others by reference. */
	String featureText(Feature f) {
		if (f == null) return "null";
		if (!f.getChainingFeature().isEmpty()) {
			return f.getChainingFeature().stream().map(this::ref).collect(Collectors.joining("."));
		}
		return ref(f);
	}

	private static String describe(Element e) {
		try {
			String p = e.path();
			return p == null ? "" : p;
		} catch (RuntimeException ex) {
			return "";
		}
	}

	// ── UUIDv5 (RFC 4122 §4.3, SHA-1) ───────────────────────────────────────

	static UUID uuid5(UUID ns, String name) {
		try {
			MessageDigest sha1 = MessageDigest.getInstance("SHA-1");
			sha1.update(toBytes(ns));
			sha1.update(name.getBytes(StandardCharsets.UTF_8));
			byte[] h = sha1.digest();
			h[6] = (byte) ((h[6] & 0x0f) | 0x50);
			h[8] = (byte) ((h[8] & 0x3f) | 0x80);
			long msb = 0, lsb = 0;
			for (int i = 0; i < 8; i++) msb = (msb << 8) | (h[i] & 0xff);
			for (int i = 8; i < 16; i++) lsb = (lsb << 8) | (h[i] & 0xff);
			return new UUID(msb, lsb);
		} catch (Exception ex) {
			throw new IllegalStateException(ex);
		}
	}

	private static byte[] toBytes(UUID u) {
		byte[] b = new byte[16];
		long msb = u.getMostSignificantBits(), lsb = u.getLeastSignificantBits();
		for (int i = 7; i >= 0; i--) { b[i] = (byte) msb; msb >>>= 8; }
		for (int i = 15; i >= 8; i--) { b[i] = (byte) lsb; lsb >>>= 8; }
		return b;
	}
}

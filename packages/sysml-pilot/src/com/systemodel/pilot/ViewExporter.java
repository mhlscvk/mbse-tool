/*
 * Systemodel: the engineering view of a commit (sozlesme/gorunum/v1/sema.json).
 *
 * One pass over the parsed and validated elements of a request produces the structure
 * Payanda reads: definitions, usages, relations, verifications, evidence and what the
 * view could not represent ("unmapped"). The view is deterministic: same files, same
 * pilot, same output (every list is sorted by qualified name, then id).
 *
 * Only elements the user wrote are read (an element with no source node is implicit).
 * Expression evaluation is not part of version 1: an attribute whose value is not a literal gets a
 * null value and an "unmapped" entry, never a guess. Behavior (a part definition's state and action
 * flows) is read as text by FlowReader, additively to version 1.
 */
package com.systemodel.pilot;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.IdentityHashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import org.eclipse.emf.ecore.resource.Resource;
import org.eclipse.emf.ecore.util.EcoreUtil;
import org.eclipse.xtext.nodemodel.INode;
import org.eclipse.xtext.util.LineAndColumn;
import org.eclipse.xtext.nodemodel.util.NodeModelUtils;
import org.omg.sysml.lang.sysml.*;

final class ViewExporter {

	private static final Pattern NUMBER_WITH_UNIT =
			Pattern.compile("^(-?\\d+(?:\\.\\d+)?(?:[eE][-+]?\\d+)?)\\s*(?:\\[\\s*(.+?)\\s*\\])?$");
	private static final Pattern MULTIPLICITY = Pattern.compile("\\[\\s*(\\d+)\\s*\\]");
	private static final Pattern CRITERION = Pattern.compile(
			"require\\s+constraint\\s*\\{\\s*([\\w.]+)\\s*(<=|>=|==|<|>)\\s*(-?\\d+(?:\\.\\d+)?(?:[eE][-+]?\\d+)?|\"[^\"]*\"|true|false)\\s*(?:\\[\\s*(.+?)\\s*\\])?\\s*;?\\s*\\}");

	/** Specializations that give a part definition its discipline (PayandaCore). */
	private static final Map<String, String> DISCIPLINES = Map.of(
			"MekanikParca", "mechanical",
			"Mekanizma", "mechanical",
			"ElektronikKart", "electronic",
			"YazilimBileseni", "software");

	/** Library files Systemodel adds to a request (PayandaCore.library.sysml); never part of the view. */
	static final String LIBRARY_SUFFIX = ".library.sysml";

	private final Map<Resource, ModelExporter.InputFile> files;
	private final Map<Element, String> ids;
	private final Set<Element> reported = new HashSet<>();
	private final List<Map<String, Object>> unmapped = new ArrayList<>();
	private FlowReader flows;

	ViewExporter(Map<Resource, ModelExporter.InputFile> files, Map<Element, String> ids) {
		this.files = files;
		this.ids = ids;
	}

	Map<String, Object> build(String projectId, String commitId, String pilotVersion, Set<Resource> usable) {
		List<Element> all = new ArrayList<>();
		for (Resource r : usable) {
			ModelExporter.InputFile file = files.get(r);
			if (file != null && file.name().endsWith(LIBRARY_SUFFIX)) continue; // PayandaCore, added by Systemodel: not the user's model
			for (var it = r.getAllContents(); it.hasNext();) {
				if (it.next() instanceof Element e) all.add(e);
			}
		}

		flows = new FlowReader(usable);
		Set<Element> triggersOnly = triggersOnly(all);
		// Every @PayandaItem and every `attribute partNumber` outside a mark, wherever written (additive to v1:
		// the rules that read the view need the ones that are not on a part def).
		List<Map<String, Object>> marks = new ArrayList<>(), plainPartNumbers = new ArrayList<>();
		Set<String> packages = new TreeSet<>();
		List<Map<String, Object>> reqDefs = new ArrayList<>(), reqs = new ArrayList<>(), partDefs = new ArrayList<>(),
				usages = new ArrayList<>(), actionDefs = new ArrayList<>(), actions = new ArrayList<>(),
				relations = new ArrayList<>(), verifications = new ArrayList<>(), evidence = new ArrayList<>();

		for (Element e : all) {
			INode node = NodeModelUtils.getNode(e);
			if (node == null || e.eContainer() == null) continue; // implicit, or a file's root namespace
			if (e instanceof Relationship && !(e instanceof Feature)) continue;

			if (e instanceof org.omg.sysml.lang.sysml.Package p && !(e instanceof LibraryPackage)) {
				if (p.getName() != null && owner(e) == null) packages.add(qualifiedName(p));
				continue;
			}
			if (e instanceof org.omg.sysml.lang.sysml.Package) continue;
			if (e instanceof Comment || e instanceof Documentation || e instanceof TextualRepresentation) continue;
			if (e instanceof MetadataUsage mu) {
				if (isPayandaItem(mu)) marks.add(listedMark(mu));
				if (isEvidence(mu) && inVerification(mu)) evidence.add(evidence(mu));
				continue; // other metadata is read through its owner
			}
			if (e instanceof AttributeUsage a && "partNumber".equals(a.getName()) && !(owner(a) instanceof MetadataUsage)) {
				plainPartNumbers.add(plainPartNumber(a));
			}
			if (insideOpaque(e)) continue; // the inside of a requirement, verification, action or state

			if (e instanceof RequirementDefinition d) {
				Map<String, Object> m = base(e, true);
				m.put("shortName", e.getShortName());
				m.put("doc", doc(e));
				reqDefs.add(m);
			} else if (e instanceof SatisfyRequirementUsage s) {
				relations.add(satisfy(s));
			} else if (e instanceof RequirementUsage r) {
				Map<String, Object> m = base(e, true);
				m.put("shortName", e.getShortName());
				m.put("definition", ref(r.getRequirementDefinition()));
				m.put("doc", doc(e));
				m.put("owner", ownerRef(e));
				m.put("loc", loc(e));
				reqs.add(m);
			} else if (e instanceof VerificationCaseDefinition v) {
				verifications.add(verification(v));
			} else if (e instanceof PartDefinition d) {
				partDefs.add(partDefinition(d));
			} else if (e instanceof AllocationUsage a) {
				Map<String, Object> m = allocation(a);
				if (m != null) relations.add(m);
			} else if (e instanceof Connector) {
				// a connection is read as part of the owning part definition
			} else if (e instanceof PartUsage u) {
				if (!(owner(e) instanceof PartDefinition)) usages.add(usage(u));
			} else if (e instanceof ActionDefinition d) {
				actionDefs.add(ref(d));
			} else if (e instanceof PerformActionUsage) {
				// listed in the owning part definition's actions
			} else if (e instanceof ActionUsage a) {
				if (!(owner(e) instanceof PartDefinition)) actions.add(action(a));
			} else if (e instanceof PortUsage || e instanceof StateUsage
					|| e instanceof AttributeUsage && owner(e) instanceof PartDefinition) {
				// read as part of the owning part definition
			} else if (triggersOnly.contains(e)) {
				// its name is the trigger in the flow of the state
			} else if (e instanceof Definition || e instanceof Usage) {
				report(e, "unsupported-kind", null);
			}
		}

		List<Map<String, Object>> unmappedSorted = new ArrayList<>(unmapped);
		Comparator<Map<String, Object>> byName = Comparator
				.comparing((Map<String, Object> m) -> String.valueOf(m.getOrDefault("qualifiedName", m.get("name"))))
				.thenComparing(m -> String.valueOf(m.get("id")));
		for (List<Map<String, Object>> l : List.of(reqDefs, reqs, partDefs, usages, actionDefs, actions, verifications, evidence)) {
			l.sort(byName);
		}
		relations.sort(Comparator.comparing((Map<String, Object> m) -> String.valueOf(m.get("kind")))
				.thenComparing(m -> endKey(m.get("source"))).thenComparing(m -> endKey(m.get("target")))
				.thenComparing(m -> String.valueOf(m.get("id"))));
		unmappedSorted.sort(Comparator.comparing((Map<String, Object> m) -> String.valueOf(m.get("owner")))
				.thenComparing(m -> String.valueOf(m.get("kind"))).thenComparing(m -> String.valueOf(m.get("name")))
				.thenComparing(m -> String.valueOf(m.get("id"))));

		Map<String, Object> view = new LinkedHashMap<>();
		view.put("viewVersion", "1");
		view.put("projectId", projectId);
		view.put("commitId", commitId);
		view.put("pilotVersion", pilotVersion);
		view.put("packages", new ArrayList<>(packages));
		view.put("requirementDefinitions", reqDefs);
		view.put("requirements", reqs);
		view.put("partDefinitions", partDefs);
		view.put("usages", usages);
		view.put("actionDefinitions", actionDefs);
		view.put("actions", actions);
		view.put("relations", relations);
		view.put("verifications", verifications);
		view.put("evidence", evidence);
		view.put("marks", marks);
		view.put("plainPartNumbers", plainPartNumbers);
		view.put("unmapped", unmappedSorted);
		return view;
	}

	// ── Part definitions ───────────────────────────────────────────────────

	private Map<String, Object> partDefinition(PartDefinition d) {
		Map<String, Object> m = base(d, true);
		Set<String> general = generalNames(d, new LinkedHashSet<>(), new HashSet<>());
		List<String> direct = new ArrayList<>();
		for (Specialization s : d.getOwnedSpecialization()) {
			if (s.getGeneral() != null && s.getGeneral().getName() != null) direct.add(s.getGeneral().getName());
		}
		m.put("specializes", direct);
		String discipline = null;
		for (String g : general) {
			String x = DISCIPLINES.get(g);
			if (x != null) { discipline = x; break; }
		}
		m.put("discipline", discipline);
		m.put("isMechanism", general.contains("Mekanizma"));
		m.put("stage", markValue(d, "Kademe", "tur"));
		m.put("architectureLevel", markValue(d, "ArchitectureLevel", "level"));
		m.put("payandaItem", mark(d, "PayandaItem"));
		m.put("productionRef", mark(d, "ProductionRef"));

		List<Map<String, Object>> attrs = new ArrayList<>(), us = new ArrayList<>(), acts = new ArrayList<>(),
				conns = new ArrayList<>(), ports = new ArrayList<>();
		List<String> states = new ArrayList<>();
		List<Map<String, Object>> flowList = new ArrayList<>(); // declaration order
		Set<String> usageNames = new HashSet<>();
		for (Feature f : d.getOwnedFeature()) if (f instanceof PartUsage && f.getName() != null) usageNames.add(f.getName());
		for (Feature f : d.getOwnedFeature()) {
			if (NodeModelUtils.getNode(f) == null) continue;
			if (f instanceof AllocationUsage || f instanceof RequirementUsage) {
				// relations (satisfy is a requirement usage) and requirements are listed at the top level
			} else if (f instanceof Connector c) {
				Map<String, Object> cm = connection(c, usageNames);
				if (cm != null) conns.add(cm);
			} else if (f instanceof PartUsage u) us.add(usage(u));
			else if (f instanceof PortUsage p) {
				Map<String, Object> pm = new LinkedHashMap<>();
				pm.put("name", p.getName());
				pm.put("type", p.getType().isEmpty() ? null : qualifiedName(p.getType().get(0)));
				ports.add(pm);
			} else if (f instanceof StateUsage s) {
				if (s.getName() != null) states.add(s.getName());
				addFlow(flowList, s, d);
			} else if (f instanceof ActionUsage a) {
				acts.add(action(a));
				addFlow(flowList, a, d);
			} else if (f instanceof AttributeUsage a) {
				attrs.add(attribute(a, d));
			} else if (f instanceof MetadataUsage || f instanceof ReferenceUsage) {
				// read through the owner / not a model value
			} else {
				report(f, "unsupported-kind", null);
			}
		}
		for (List<Map<String, Object>> l : List.of(attrs, us, acts, ports)) {
			l.sort(Comparator.comparing((Map<String, Object> x) -> String.valueOf(x.get("name")))
					.thenComparing(x -> String.valueOf(x.get("id"))));
		}
		conns.sort(Comparator.comparing((Map<String, Object> x) -> String.valueOf(x.get("fromPath")))
				.thenComparing(x -> String.valueOf(x.get("toPath"))).thenComparing(x -> String.valueOf(x.get("kind"))));
		states.sort(Comparator.naturalOrder());
		m.put("attributes", attrs);
		m.put("usages", us);
		m.put("ports", ports);
		m.put("states", states);
		m.put("actions", acts);
		m.put("connections", conns);
		m.put("flows", flowList);
		m.put("loc", loc(d));
		return m;
	}

	/**
	 * The content of an `exhibit state` / `perform action` usage (plain state and action usages as well;
	 * accept, send, assign and the other action kinds are no flow). A flow that cannot be read is
	 * reported, never dropped: it does not stop the view.
	 */
	private void addFlow(List<Map<String, Object>> out, Feature f, Element owner) {
		String kind = f.eClass().getName();
		if (!(kind.equals("StateUsage") || kind.equals("ExhibitStateUsage") || kind.equals("PerformActionUsage")
				|| kind.equals("ActionUsage"))) return;
		try {
			Map<String, Object> flow = flows.flow(f);
			if (flow != null) {
				out.add(flow);
				return;
			}
		} catch (RuntimeException | StackOverflowError ex) {
			report(f, "unreadable-behavior", ex.getClass().getSimpleName());
			return;
		}
		report(f, "unreadable-behavior", "no element JSON");
	}

	private Map<String, Object> attribute(AttributeUsage a, Element ownerDef) {
		Map<String, Object> m = new LinkedHashMap<>();
		m.put("name", a.getName());
		String text = valueText(a);
		Object value = null;
		String unit = null;
		if (text != null) {
			Matcher n = NUMBER_WITH_UNIT.matcher(text);
			if (n.matches()) {
				value = number(n.group(1));
				unit = n.group(2);
			} else if (text.length() >= 2 && text.startsWith("\"") && text.endsWith("\"")) {
				value = text.substring(1, text.length() - 1);
			} else if (text.equals("true") || text.equals("false")) {
				value = Boolean.valueOf(text);
			} else {
				report(a, "non-literal-value", text);
			}
		}
		m.put("value", value);
		m.put("unit", unit);
		m.put("loc", loc(a));
		MetadataUsage src = metadata(a, "ValueSource");
		if (src != null) {
			Map<String, Object> vs = new LinkedHashMap<>();
			vs.put("id", ids.get(src));
			Map<String, Object> values = values(src);
			vs.put("source", values.get("source"));
			vs.put("sourceRef", values.get("sourceRef"));
			vs.put("recordedAt", values.get("recordedAt"));
			vs.put("ownerApp", values.get("ownerApp"));
			m.put("valueSource", vs);
		} else {
			m.put("valueSource", null);
		}
		return m;
	}

	private Map<String, Object> usage(PartUsage u) {
		Map<String, Object> m = new LinkedHashMap<>();
		m.put("id", ids.get(u));
		m.put("name", u.getName());
		Type t = u.getType().isEmpty() ? null : u.getType().get(0);
		m.put("definition", t instanceof PartDefinition ? ref(t) : null);
		INode node = NodeModelUtils.getNode(u);
		int n = 1;
		if (node != null) {
			String head = node.getText();
			int cut = head.indexOf('{');
			if (cut >= 0) head = head.substring(0, cut);
			Matcher mm = MULTIPLICITY.matcher(head);
			if (mm.find()) n = Integer.parseInt(mm.group(1));
		}
		m.put("multiplicity", n);
		// Written in the text: an untyped `part x;` still has the implicit library type.
		m.put("typed", u.getOwnedSpecialization().stream().anyMatch(s -> NodeModelUtils.getNode(s) != null));
		m.put("isReference", u.isReference());
		m.put("loc", loc(u));
		return m;
	}

	private Map<String, Object> action(ActionUsage a) {
		Map<String, Object> m = new LinkedHashMap<>();
		m.put("id", ids.get(a));
		m.put("name", a.getName());
		Type t = a instanceof PerformActionUsage p && p.getPerformedAction() != null
				? p.getPerformedAction()
				: a.getType().isEmpty() ? null : a.getType().get(0);
		m.put("definition", t instanceof ActionDefinition ? ref(t) : t instanceof ActionUsage ? ref(t) : null);
		m.put("actionDefinition", actionDefinition(a));
		m.put("owner", ownerRef(a));
		m.put("loc", loc(a));
		return m;
	}

	/**
	 * The ActionDefinition the usage is typed by (a perform action's own type), null when it has none.
	 * Only a definition written in the request's files (PayandaCore's included) counts: the implicit
	 * library type `Action` of an untyped action is no function.
	 */
	private Map<String, Object> actionDefinition(ActionUsage a) {
		for (var d : a.getActionDefinition()) {
			if (d instanceof ActionDefinition ad && files.containsKey(ad.eResource())) return ref(ad);
		}
		return null;
	}

	private Map<String, Object> connection(Connector c, Set<String> usageNames) {
		List<String> ends = new ArrayList<>();
		for (Feature end : c.getConnectorEnd()) {
			var rs = end.getOwnedReferenceSubsetting();
			ends.add(rs == null ? null : path(rs.getReferencedFeature()));
		}
		if (ends.size() < 2 || ends.get(0) == null || ends.get(1) == null) return null;
		Map<String, Object> m = new LinkedHashMap<>();
		m.put("kind", c.eClass().getName());
		m.put("from", head(ends.get(0), usageNames));
		m.put("to", head(ends.get(1), usageNames));
		m.put("fromPath", ends.get(0));
		m.put("toPath", ends.get(1));
		return m;
	}

	/** The sub-part a connection end starts at, or null when the end is the definition's own boundary. */
	private static String head(String path, Set<String> usageNames) {
		String first = path.contains(".") ? path.substring(0, path.indexOf('.')) : path;
		return usageNames.contains(first) ? first : null;
	}

	// ── Relations ──────────────────────────────────────────────────────────

	private Map<String, Object> satisfy(SatisfyRequirementUsage s) {
		Map<String, Object> m = new LinkedHashMap<>();
		m.put("id", ids.get(s));
		m.put("kind", "satisfy");
		Feature source = s.getSatisfyingFeature();
		Element ownerEl = owner(s);
		Map<String, Object> src = new LinkedHashMap<>();
		if (source != null && !(source instanceof ReferenceUsage && source.getName() == null)) {
			src = end(source);
		} else if (ownerEl != null) {
			src = end(ownerEl);
		}
		m.put("source", src);
		m.put("target", end(s.getSatisfiedRequirement()));
		m.put("owner", ownerRef(s));
		m.put("loc", loc(s));
		return m;
	}

	private Map<String, Object> allocation(AllocationUsage a) {
		List<Feature> ends = new ArrayList<>();
		for (Feature end : a.getConnectorEnd()) {
			var rs = end.getOwnedReferenceSubsetting();
			ends.add(rs == null ? null : rs.getReferencedFeature());
		}
		if (ends.size() < 2 || ends.get(0) == null || ends.get(1) == null) {
			report(a, "unresolved-allocation", null);
			return null;
		}
		Map<String, Object> m = new LinkedHashMap<>();
		m.put("id", ids.get(a));
		m.put("kind", "allocate");
		m.put("source", end(ends.get(0)));
		m.put("target", end(ends.get(1)));
		m.put("owner", ownerRef(a));
		m.put("loc", loc(a));
		return m;
	}

	/** A relation end: the element it resolves to, its definition and the written usage chain. */
	private Map<String, Object> end(Element e) {
		Map<String, Object> m = new LinkedHashMap<>();
		if (e == null) {
			m.put("element", unknownRef());
			m.put("path", new ArrayList<String>());
			return m;
		}
		Element last = e;
		List<String> path = new ArrayList<>();
		if (e instanceof Feature f && !f.getChainingFeature().isEmpty()) {
			for (Feature c : f.getChainingFeature()) path.add(c.getName());
			last = f.getChainingFeature().get(f.getChainingFeature().size() - 1);
		} else if (e instanceof Feature f && !(f instanceof PartUsage && owner(f) == null) && f.getName() != null
				&& !(e instanceof RequirementUsage) && !(e instanceof PartDefinition)) {
			path.add(f.getName());
		}
		m.put("element", ref(last));
		Type def = null;
		if (last instanceof Definition d) def = d;
		else if (last instanceof Usage u && !u.getType().isEmpty()) def = u.getType().get(0);
		if (def instanceof PartDefinition) m.put("definition", ref(def));
		m.put("path", path);
		return m;
	}

	private static String endKey(Object end) {
		if (end instanceof Map<?, ?> m && m.get("element") instanceof Map<?, ?> el) {
			return String.valueOf(el.get("qualifiedName") != null ? el.get("qualifiedName") : el.get("name")) + "|" + m.get("path");
		}
		return "";
	}

	// ── Verification ───────────────────────────────────────────────────────

	private Map<String, Object> verification(VerificationCaseDefinition v) {
		Map<String, Object> m = new LinkedHashMap<>();
		m.put("id", ids.get(v));
		m.put("name", v.getName());
		m.put("qualifiedName", qualifiedName(v));
		m.put("shortName", v.getShortName());
		Type subject = null;
		if (v.getSubjectParameter() != null && !v.getSubjectParameter().getType().isEmpty()) {
			subject = v.getSubjectParameter().getType().get(0);
		}
		m.put("subject", subject == null ? null : ref(subject));
		List<Map<String, Object>> verifies = new ArrayList<>();
		RequirementUsage objective = v.getObjectiveRequirement();
		if (objective != null) {
			for (Relationship r : objective.getOwnedRelationship()) {
				if (r instanceof RequirementVerificationMembership rm && rm.getVerifiedRequirement() != null) {
					verifies.add(ref(rm.getVerifiedRequirement()));
				}
			}
		}
		verifies.sort(Comparator.comparing((Map<String, Object> x) -> String.valueOf(x.get("qualifiedName")))
				.thenComparing(x -> String.valueOf(x.get("id"))));
		m.put("verifies", verifies);
		m.put("doc", doc(v));
		List<Map<String, Object>> criteria = new ArrayList<>();
		INode node = NodeModelUtils.getNode(v);
		if (node != null) {
			Matcher c = CRITERION.matcher(node.getText());
			while (c.find()) {
				Map<String, Object> cm = new LinkedHashMap<>();
				cm.put("feature", c.group(1));
				cm.put("op", c.group(2));
				String raw = c.group(3);
				Object value = raw.startsWith("\"") ? raw.substring(1, raw.length() - 1)
						: raw.equals("true") || raw.equals("false") ? (Object) Boolean.valueOf(raw) : number(raw);
				cm.put("value", value);
				cm.put("unit", c.group(4));
				criteria.add(cm);
			}
		}
		m.put("criteria", criteria);
		// A constraint of the objective that is not of the supported form is not in `criteria`: say so.
		if (objective != null) {
			for (ConstraintUsage c : objective.getRequiredConstraint()) {
				// `verify r;` is listed here too: it is read into `verifies`, not a criterion.
				if (c.getOwningRelationship() instanceof RequirementVerificationMembership) continue;
				INode written = c.getOwningRelationship() == null ? null : NodeModelUtils.getNode(c.getOwningRelationship());
				if (written != null && c.eResource() == v.eResource() && !CRITERION.matcher(written.getText()).find()) {
					report(c, "unsupported-criterion", v, "A verification criterion not of the form `subject.attribute <op> value [unit]` is not read.");
				}
			}
		}
		m.put("loc", loc(v));
		return m;
	}

	private Map<String, Object> evidence(MetadataUsage mu) {
		Map<String, Object> m = new LinkedHashMap<>();
		m.put("id", ids.get(mu));
		Element o = owner(mu);
		m.put("case", o instanceof Namespace && o.getShortName() != null ? o.getShortName() : o == null ? "" : String.valueOf(o.getName()));
		m.put("values", values(mu));
		return m;
	}

	private static boolean isEvidence(MetadataUsage mu) {
		return mu.getMetadataDefinition() != null && "Evidence".equals(mu.getMetadataDefinition().getName());
	}

	private static boolean inVerification(Element e) {
		for (Element x = owner(e); x != null; x = owner(x)) {
			if (x instanceof VerificationCaseDefinition || x instanceof VerificationCaseUsage) return true;
		}
		return false;
	}

	// ── Helpers ────────────────────────────────────────────────────────────

	/** True when e lies inside a requirement, verification, action, state or constraint (version 1 does not read their insides). */
	private static boolean insideOpaque(Element e) {
		for (Element x = owner(e); x != null; x = owner(x)) {
			if (x instanceof RequirementDefinition || x instanceof RequirementUsage || x instanceof VerificationCaseDefinition
					|| x instanceof VerificationCaseUsage || x instanceof ActionDefinition || x instanceof ActionUsage
					|| x instanceof StateDefinition || x instanceof StateUsage || x instanceof ConstraintDefinition
					|| x instanceof ConstraintUsage || x instanceof Connector || x instanceof MetadataUsage) return true;
		}
		return false;
	}

	/** The attribute definitions that are named only as what a transition accepts (`accept OlcumZamani`). */
	private static Set<Element> triggersOnly(List<Element> all) {
		Set<Element> candidates = new HashSet<>(), triggers = new HashSet<>(), others = new HashSet<>();
		for (Element e : all) if (e instanceof AttributeDefinition && NodeModelUtils.getNode(e) != null) candidates.add(e);
		if (candidates.isEmpty()) return candidates;
		for (Element e : all) {
			Element to = e instanceof Specialization g ? g.getGeneral()
					: e instanceof Membership m && !(e instanceof OwningMembership) ? m.getMemberElement() : null;
			if (to == null || !candidates.contains(to) || EcoreUtil.isAncestor(to, e)) continue;
			(e instanceof FeatureTyping t && isTrigger(t.getTypedFeature()) ? triggers : others).add(to);
		}
		triggers.removeAll(others);
		return triggers;
	}

	/** The payload of the `accept` of a transition. */
	private static boolean isTrigger(Feature payload) {
		return payload != null && owner(payload) instanceof AcceptActionUsage a && owner(a) instanceof TransitionUsage t
				&& t.getTriggerAction().contains(a);
	}

	private void report(Element e, String reason, String message) {
		report(e, reason, owner(e), message);
	}

	/** `o` is the element the entry is listed under. */
	private void report(Element e, String reason, Element o, String message) {
		if (!reported.add(e)) return;
		Map<String, Object> m = new LinkedHashMap<>();
		m.put("id", ids.get(e));
		m.put("kind", e.eClass().getName());
		m.put("reason", reason);
		m.put("owner", o == null ? null : qualifiedName(o));
		m.put("name", e.getName());
		m.put("message", message);
		m.put("loc", loc(e));
		unmapped.add(m);
	}

	private static Element owner(Element e) {
		Element p = StableIds.parentOf(e);
		return p == null || p.eContainer() == null ? null : p; // a file's root namespace is no owner
	}

	/**
	 * The qualified name of e. The pilot gives none to a member whose name an earlier member of the same
	 * namespace has (nor to anything inside it): such an element gets the name it would have without the
	 * other one, so qualified names are not unique in the view; ids are. Null only for an element without a
	 * name, or inside one.
	 */
	private static String qualifiedName(Element e) {
		String known = e.getQualifiedName();
		if (known != null) return known;
		Namespace in = e.getOwningNamespace();
		if (e.getName() == null || in == null) return null;
		if (in.getOwner() == null) return e.escapedName();
		String outer = qualifiedName(in);
		return outer == null ? null : outer + "::" + e.escapedName();
	}

	private Map<String, Object> base(Element e, boolean withQualified) {
		Map<String, Object> m = new LinkedHashMap<>();
		m.put("id", ids.get(e));
		m.put("name", e.getName());
		if (withQualified) m.put("qualifiedName", qualifiedName(e));
		return m;
	}

	private Map<String, Object> ref(Element e) {
		if (e == null) return null;
		Map<String, Object> m = new LinkedHashMap<>();
		m.put("id", ids.get(e) != null ? ids.get(e) : e.getElementId());
		m.put("name", e.getName() != null ? e.getName() : "");
		String qualified = qualifiedName(e);
		if (qualified != null) m.put("qualifiedName", qualified);
		return m;
	}

	private static Map<String, Object> unknownRef() {
		Map<String, Object> m = new LinkedHashMap<>();
		m.put("id", "");
		m.put("name", "");
		return m;
	}

	private Map<String, Object> ownerRef(Element e) {
		Element o = owner(e);
		return o == null || o instanceof org.omg.sysml.lang.sysml.Package ? null : ref(o);
	}

	private Map<String, Object> loc(Element e) {
		INode node = NodeModelUtils.getNode(e);
		ModelExporter.InputFile f = files.get(e.eResource());
		if (node == null || f == null) return null;
		Map<String, Object> m = new LinkedHashMap<>();
		m.put("file", f.name());
		m.put("line", node.getStartLine());
		LineAndColumn from = NodeModelUtils.getLineAndColumn(node, node.getOffset());
		LineAndColumn to = NodeModelUtils.getLineAndColumn(node, node.getEndOffset());
		m.put("column", from.getColumn());
		m.put("endLine", to.getLine());
		m.put("endColumn", to.getColumn());
		return m;
	}

	private static String doc(Element e) {
		for (Documentation d : e.getDocumentation()) {
			if (d.getBody() != null) return d.getBody().trim();
		}
		return null;
	}

	private static Object number(String s) {
		double d = Double.parseDouble(s);
		return d == Math.rint(d) && Math.abs(d) < 1e15 && !s.contains(".") && !s.contains("e") && !s.contains("E")
				? (Object) Long.valueOf((long) d) : (Object) Double.valueOf(d);
	}

	private static String path(Feature f) {
		if (f == null) return null;
		if (f.getChainingFeature().isEmpty()) return qualifiedName(f);
		StringBuilder b = new StringBuilder();
		for (Feature c : f.getChainingFeature()) {
			if (b.length() > 0) b.append('.');
			b.append(c.getName());
		}
		return b.toString();
	}

	/** The text of an attribute's value expression, or null. */
	private static String valueText(Feature f) {
		for (Relationship r : f.getOwnedRelationship()) {
			if (r instanceof FeatureValue fv && fv.getValue() != null) {
				INode n = NodeModelUtils.getNode(fv.getValue());
				if (n != null) return n.getText().trim();
			}
		}
		return null;
	}

	private static Set<String> generalNames(Type t, Set<String> out, Set<Type> seen) {
		if (!seen.add(t)) return out;
		for (Specialization s : t.getOwnedSpecialization()) {
			Type g = s.getGeneral();
			if (g == null) continue;
			if (g.getName() != null) out.add(g.getName());
			generalNames(g, out, seen);
		}
		return out;
	}

	private static MetadataUsage metadata(Element e, String definitionName) {
		if (!(e instanceof Namespace n)) return null;
		for (Element o : n.getOwnedElement()) {
			if (o instanceof MetadataUsage mu && mu.getMetadataDefinition() != null
					&& definitionName.equals(mu.getMetadataDefinition().getName())) return mu;
		}
		return null;
	}

	private static boolean isPayandaItem(MetadataUsage mu) {
		return mu.getMetadataDefinition() != null && "PayandaItem".equals(mu.getMetadataDefinition().getName());
	}

	/** One @PayandaItem, with the element it marks and where each of its fields is written. */
	private Map<String, Object> listedMark(MetadataUsage mu) {
		Element marked = owner(mu);
		Map<String, Object> m = new LinkedHashMap<>();
		m.put("id", ids.get(mu));
		m.put("element", ref(marked));
		m.put("onPartDefinition", marked instanceof PartDefinition);
		m.put("values", values(mu));
		m.put("loc", loc(mu));
		Map<String, Object> fields = new LinkedHashMap<>();
		for (Feature ft : mu.getOwnedFeature()) {
			Map<String, Object> at = ft.getName() == null ? null : loc(ft);
			if (at != null) fields.put(ft.getName(), at);
		}
		m.put("fieldLocs", fields);
		return m;
	}

	private Map<String, Object> plainPartNumber(AttributeUsage a) {
		String text = valueText(a);
		Map<String, Object> m = new LinkedHashMap<>();
		m.put("owner", ref(owner(a)));
		m.put("value", text != null && text.length() >= 2 && text.startsWith("\"") && text.endsWith("\"")
				? text.substring(1, text.length() - 1) : null);
		m.put("loc", loc(a));
		return m;
	}

	private Map<String, Object> mark(Element e, String definitionName) {
		MetadataUsage mu = metadata(e, definitionName);
		if (mu == null) return null;
		Map<String, Object> m = new LinkedHashMap<>();
		m.put("id", ids.get(mu));
		m.put("values", values(mu));
		m.put("loc", loc(mu));
		return m;
	}

	private String markValue(Element e, String definitionName, String field) {
		MetadataUsage mu = metadata(e, definitionName);
		if (mu == null) return null;
		Object v = values(mu).get(field);
		return v == null ? null : String.valueOf(v);
	}

	/** A metadata usage's fields: strings unquoted, enum literals as their last name, numbers as numbers. */
	private static Map<String, Object> values(MetadataUsage mu) {
		Map<String, Object> values = new LinkedHashMap<>();
		for (Feature ft : mu.getOwnedFeature()) {
			if (ft.getName() == null) continue;
			String text = valueText(ft);
			if (text == null) continue;
			Object v;
			Matcher n = NUMBER_WITH_UNIT.matcher(text);
			if (text.length() >= 2 && text.startsWith("\"") && text.endsWith("\"")) v = text.substring(1, text.length() - 1);
			else if (n.matches() && n.group(2) == null) v = number(n.group(1));
			else if (text.equals("true") || text.equals("false")) v = Boolean.valueOf(text);
			else v = text.contains("::") ? text.substring(text.lastIndexOf("::") + 2) : text;
			values.put(ft.getName(), v);
		}
		return values;
	}
}

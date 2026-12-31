/*
 * Systemodel: behavior flows of the engineering view (sozlesme/gorunum/v1 -> partDefinitions[].flows).
 *
 * A flow is a part definition's `exhibit state x : T;` or `perform action y : T;` usage. Its content
 * (states and their entry/do/exit, transitions with accept/at/after/when, if and do; actions with
 * first/then, start/done, decide/merge/fork/join) is read from the Systems Modeling API JSON of the
 * elements, the shape Payanda read before the view existed (payanda_mvp/davranis.py, of which this
 * is the port; the golden models pin the equality). An expression that cannot be resolved is not
 * hidden: it shows as "…". An `if`, `while`, `loop` or `for` stays one action node; its condition and
 * the flows of its branches or body are on that node (control, condition, blocks); an entry, do, exit or
 * effect with such steps inside has them as a block too (entryBlock …).
 *
 * The JSON of an element is made when a flow first needs it (serializing every element of a project is
 * what a full export costs, and a view must not). Only the request's own files (and PayandaCore) are
 * indexed; a library element is looked up by its element id, and only for the name of a reference.
 */
package com.systemodel.pilot;

import java.math.BigDecimal;
import java.math.MathContext;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

import org.eclipse.emf.ecore.resource.Resource;
import org.omg.sysml.lang.sysml.Element;

final class FlowReader {

	private static final int MAX_DEPTH = 4;
	private static final String UNKNOWN = "…";
	private static final Map<String, String> CONTROL = Map.of("DecisionNode", "decide", "MergeNode", "merge",
			"ForkNode", "fork", "JoinNode", "join");
	private static final Set<String> ACTION_TYPES = Set.of("ActionUsage", "PerformActionUsage", "AcceptActionUsage",
			"SendActionUsage", "AssignmentActionUsage", "IfActionUsage", "WhileLoopActionUsage", "ForLoopActionUsage",
			"CalculationUsage");
	private static final Map<String, String> CONTROL_ACTIONS = Map.of("IfActionUsage", "if",
			"WhileLoopActionUsage", "while", "ForLoopActionUsage", "for");
	private static final Set<String> PARAMETER_OWNERS = Set.of("ActionDefinition", "ActionUsage", "PerformActionUsage",
			"ForLoopActionUsage");
	private static final Set<String> STATE_TYPES = Set.of("StateUsage", "ExhibitStateUsage");
	private static final Set<String> BODY_TYPES = new HashSet<>();
	static {
		BODY_TYPES.addAll(STATE_TYPES);
		BODY_TYPES.addAll(ACTION_TYPES);
		BODY_TYPES.addAll(CONTROL.keySet());
		BODY_TYPES.add("TransitionUsage");
		BODY_TYPES.add("SuccessionAsUsage");
	}

	private final ModelExporter.Serializer serializer = new ModelExporter.Serializer();
	private final List<Resource> resources = new ArrayList<>();
	private final Map<String, Element> elements = new HashMap<>();          // element id -> element (the request's files)
	private final Map<String, Map<String, Object>> json = new HashMap<>();  // made on demand, kept
	private boolean dirty = true;                                           // elements may have appeared since the map was made
	private Map<String, Element> outside;                                   // everything else the resource set holds (library)

	FlowReader(Iterable<Resource> resources) {
		for (Resource r : resources) this.resources.add(r);
	}

	// ── index: an element's JSON is made when the flow first needs it ──────────

	private void refresh() {
		if (!dirty) return;
		dirty = false;
		for (Resource r : resources) {
			for (var it = r.getAllContents(); it.hasNext();) {
				if (it.next() instanceof Element e && e.getElementId() != null) elements.putIfAbsent(e.getElementId(), e);
			}
		}
	}

	/** The element's API JSON by id; null for an element outside the request's files (the library). */
	private Map<String, Object> byId(String id) {
		if (id == null) return null;
		Map<String, Object> hit = json.get(id);
		if (hit != null) return hit;
		Element e = elements.get(id);
		if (e == null) {
			refresh();      // serializing creates implicit elements (derived properties): look again once
			e = elements.get(id);
			if (e == null) return null;
		}
		try {
			hit = serializer.toApi(e);
		} catch (RuntimeException ex) {
			return null;
		}
		dirty = true;
		json.put(id, hit);
		return hit;
	}

	private Element library(String id) {
		if (outside == null) {
			outside = new HashMap<>();
			for (Resource r : resources) {
				if (r.getResourceSet() == null) continue;
				for (Resource other : r.getResourceSet().getResources()) {
					for (var it = other.getAllContents(); it.hasNext();) {
						if (it.next() instanceof Element e && e.getElementId() != null) outside.putIfAbsent(e.getElementId(), e);
					}
				}
				break;
			}
		}
		return outside.get(id);
	}

	// ── JSON helpers (the Python `.get`, `first`, `ix.get`, `ix.all`) ────────────

	@SuppressWarnings("unchecked")
	private static Map<String, Object> asMap(Object o) {
		return o instanceof Map<?, ?> m ? (Map<String, Object>) m : null;
	}

	private static List<?> asList(Object o) {
		if (o == null) return List.of();
		return o instanceof List<?> l ? l : List.of(o);
	}

	private static String str(Object o) {
		return o == null ? null : o.toString();
	}

	private static String type(Map<String, Object> e) {
		return str(e.get("@type"));
	}

	private static String nameOf(Map<String, Object> e) {
		if (e == null) return null;
		Object d = e.get("declaredName");
		if (d != null && !d.toString().isEmpty()) return d.toString();
		Object n = e.get("name");
		return n == null || n.toString().isEmpty() ? null : n.toString();
	}

	/** A reference (map with @id, list of them, or an id) is resolved to the element's JSON, else null. */
	private Map<String, Object> get(Object ref) {
		if (ref instanceof List<?> l) ref = l.isEmpty() ? null : l.get(0);
		if (ref == null) return null;
		Map<String, Object> m = asMap(ref);
		Object id = m != null ? m.get("@id") : ref;
		return id == null ? null : byId(id.toString());
	}

	private Map<String, Object> first(Object v) {
		return get(v);
	}

	/** The first reference of a list (or the single value) as it is, resolved later. */
	private static Object firstRef(Object v) {
		if (v instanceof List<?> l) return l.isEmpty() ? null : l.get(0);
		return v;
	}

	private List<Map<String, Object>> all(Object refs) {
		List<Map<String, Object>> out = new ArrayList<>();
		for (Object r : asList(refs)) {
			Map<String, Object> m = asMap(r);
			Object id = m != null ? m.get("@id") : null;
			Map<String, Object> el = id == null ? null : byId(id.toString());
			if (el != null) out.add(el);
		}
		return out;
	}

	private String refName(Object ref) {
		Map<String, Object> el = get(ref);
		if (el != null) return nameOf(el);
		Map<String, Object> m = asMap(ref);
		Object id = m != null ? m.get("@id") : ref;
		Element lib = id == null ? null : library(id.toString());
		if (lib == null) return null;
		return lib.getDeclaredName() != null ? lib.getDeclaredName() : lib.getName();
	}

	// ── expressions ──────────────────────────────────────────────────────────

	private Map<String, Object> value(Map<String, Object> feature) {
		if (feature == null) return null;
		for (Map<String, Object> r : all(feature.get("ownedRelationship"))) {
			if ("FeatureValue".equals(type(r))) return get(r.get("value"));
		}
		return null;
	}

	private String featurePath(Object ref) {
		Map<String, Object> el = get(ref);
		if (el == null) return ref != null ? refName(ref) : null;
		List<?> chain = asList(el.get("chainingFeature"));
		if (!chain.isEmpty()) {
			List<String> parts = new ArrayList<>();
			for (Object c : chain) {
				String n = nameOf(get(c));
				parts.add(n != null ? n : UNKNOWN);
			}
			return String.join(".", parts);
		}
		return nameOf(el);
	}

	private List<String> args(Map<String, Object> e) {
		List<String> out = new ArrayList<>();
		for (Map<String, Object> a : all(e.get("argument"))) out.add(expr(a, 0));
		return out;
	}

	private static String number(Object v) {
		if (v instanceof Number n) {
			double d = n.doubleValue();
			if (Double.isNaN(d) || Double.isInfinite(d)) return String.valueOf(d);
			if (d == Math.rint(d) && Math.abs(d) < 1e6) return String.valueOf((long) d);
			String s = new BigDecimal(d).round(new MathContext(6)).stripTrailingZeros().toPlainString();
			return s;
		}
		return String.valueOf(v);
	}

	String expr(Map<String, Object> e, int depth) {
		if (e == null || depth > 12) return UNKNOWN;
		String t = type(e);
		switch (t == null ? "" : t) {
			case "LiteralBoolean":
				return Boolean.TRUE.equals(e.get("value")) ? "true" : "false";
			case "LiteralString":
				return "\"" + e.get("value") + "\"";
			case "LiteralInteger":
			case "LiteralRational":
				return number(e.get("value"));
			case "LiteralInfinity":
				return "*";
			case "NullExpression":
				return "null";
			case "FeatureReferenceExpression": {
				String p = local(firstRef(e.get("referent")), featurePath(firstRef(e.get("referent"))));
				if (p != null) return p;
				Map<String, Object> inner = wrapped(e);
				return inner != null ? expr(inner, depth + 1) : UNKNOWN;
			}
			case "FeatureChainExpression": {
				List<Map<String, Object>> as = all(e.get("argument"));
				String src = !as.isEmpty() ? expr(as.get(0), depth + 1) : operand(e, depth);
				String tf = featurePath(firstRef(e.get("targetFeature")));
				return src + "." + (tf != null ? tf : UNKNOWN);
			}
			case "ConstructorExpression": {
				String p = featurePath(firstRef(e.get("instantiatedType")));
				return p != null ? p : UNKNOWN;
			}
			case "TriggerInvocationExpression": {
				List<String> a = args(e);
				String kind = e.get("kind") == null ? "" : e.get("kind").toString();
				return (kind + " " + (!a.isEmpty() ? a.get(0) : operand(e, depth))).strip();
			}
			case "OperatorExpression": {
				String op = str(e.get("operator"));
				List<String> a = new ArrayList<>();
				for (Map<String, Object> x : all(e.get("argument"))) a.add(expr(x, depth + 1));
				if ("[".equals(op) && a.size() == 2) return a.get(0) + " [" + a.get(1) + "]";
				if (a.size() == 1) {
					boolean alpha = op != null && !op.isEmpty() && op.chars().allMatch(Character::isLetter);
					return alpha ? op + " " + a.get(0) : (op == null ? "None" : op) + a.get(0);
				}
				return a.isEmpty() ? UNKNOWN : String.join(" " + op + " ", a);
			}
			case "InvocationExpression": {
				Object fnRef = e.get("function");
				if (fnRef == null || (fnRef instanceof List<?> l && l.isEmpty())) fnRef = e.get("instantiatedType");
				String fn = featurePath(firstRef(fnRef));
				return (fn != null ? fn : UNKNOWN) + "(" + String.join(", ", args(e)) + ")";
			}
			default:
				return e.get("declaredName") != null && !e.get("declaredName").toString().isEmpty()
						? nameOf(e) : UNKNOWN;
		}
	}

	// ── structured expressions ───────────────────────────────────────────────

	private static final Set<String> BINARY = Set.of("implies", "or", "xor", "and", "==", "!=", "===", "!==",
			"<", ">", "<=", ">=", "+", "-", "*", "/", "%", "**");
	private static final Set<String> UNARY = Set.of("not", "!", "-", "+");

	private static Map<String, Object> branch(String k, Object... pairs) {
		Map<String, Object> m = new LinkedHashMap<>();
		m.put("k", k);
		for (int i = 0; i + 1 < pairs.length; i += 2) m.put((String) pairs[i], pairs[i + 1]);
		return m;
	}

	/**
	 * The expression as a tree for consumers that evaluate it: {k:"sabit",v}, {k:"ad",ad}, {k:"tek",isl,a},
	 * {k:"cift",isl,a,b}. Units are dropped. null when any part has no such form; the text stays.
	 */
	Map<String, Object> tree(Map<String, Object> e, int depth) {
		if (e == null || depth > 12) return null;
		String t = type(e);
		switch (t == null ? "" : t) {
			case "LiteralBoolean":
				return branch("sabit", "v", Boolean.TRUE.equals(e.get("value")));
			case "LiteralString":
				return branch("sabit", "v", String.valueOf(e.get("value")));
			case "LiteralInteger":
			case "LiteralRational": {
				Object v = e.get("value");
				return v instanceof Number n && Double.isFinite(n.doubleValue()) ? branch("sabit", "v", n) : null;
			}
			case "FeatureReferenceExpression":
			case "FeatureChainExpression": {
				Map<String, Object> inner = wrapped(e);
				if (inner != null) return tree(inner, depth + 1);
				String path = expr(e, depth);
				return path.contains(UNKNOWN) ? null : branch("ad", "ad", path);
			}
			case "OperatorExpression": {
				String op = str(e.get("operator"));
				List<Map<String, Object>> args = all(e.get("argument"));
				if (op == null || args.isEmpty()) return null;
				if ("[".equals(op)) return tree(args.get(0), depth + 1);
				if (args.size() == 1) {
					Map<String, Object> a = UNARY.contains(op) ? tree(args.get(0), depth + 1) : null;
					return a == null ? null : branch("tek", "isl", "!".equals(op) ? "not" : op, "a", a);
				}
				if (!BINARY.contains(op)) return null;
				Map<String, Object> left = tree(args.get(0), depth + 1);
				for (int i = 1; i < args.size() && left != null; i++) {
					Map<String, Object> right = tree(args.get(i), depth + 1);
					left = right == null ? null : branch("cift", "isl", op, "a", left, "b", right);
				}
				return left;
			}
			default:
				return null;
		}
	}

	/** What an action assigns, in the order of its text: {target, value: tree or null}. */
	private static final class Assigned {
		final List<Map<String, Object>> set = new ArrayList<>();
		/** Some do not always run, or it is not known in which order they do. */
		boolean conditional;
		/** Something outside the action is set through one of its parameters: which one is not known here. */
		boolean elsewhere;
		/** The definitions and referred actions being read: one that contains itself is read once. */
		final Set<String> open = new HashSet<>();
	}

	/**
	 * Adds the assignments of an action: its own, those of the action it refers to (`entry hazir;`), and those of the
	 * action definition that types it (or that this definition specializes). An action with both runs both, in an order
	 * the model does not give: conditional when that matters.
	 * An `if`, a loop, a `decide` or a guarded succession inside makes them conditional.
	 */
	private void gather(Map<String, Object> a, Assigned out, int depth) {
		if (a == null || depth > 24) return;
		if ("AssignmentActionUsage".equals(type(a))) {
			Map<String, Object> one = new LinkedHashMap<>();
			one.put("target", assignTarget(a));
			one.put("value", tree(get(firstRef(a.get("valueExpression"))), 0));
			out.set.add(one);
			if (throughParameter(a)) out.elsewhere = true;
			return;
		}
		if (CONTROL_ACTIONS.containsKey(type(a))) out.conditional = true;
		Map<String, Object> rs = get(firstRef(a.get("ownedReferenceSubsetting")));
		if (rs != null) {
			Map<String, Object> to = get(firstRef(rs.get("referencedFeature")));
			if (to == null || !ACTION_TYPES.contains(type(to)) || !out.open.add(str(to.get("@id")))) return;
			gather(to, out, depth + 1);
			out.open.remove(str(to.get("@id")));
			return;
		}
		boolean definition = "ActionDefinition".equals(type(a));
		List<Map<String, Object>> definitions = new ArrayList<>();
		if (definition) {
			definitions.addAll(generals(a));
		} else if (definitionOf(a, "action") != null) {
			definitions.add(definitionOf(a, "action"));
		}
		boolean typed = !definition && !definitions.isEmpty();
		if (typed) typedBy.addLast(typed(a, definitions.get(0)));
		int start = out.set.size();
		for (Map<String, Object> x : all(a.get("ownedFeature"))) {
			if ("DecisionNode".equals(type(x)) || firstRef(x.get("guardExpression")) != null) out.conditional = true;
			if (ACTION_TYPES.contains(type(x))) gather(x, out, depth + 1);
		}
		for (Map<String, Object> d : definitions) {
			String id = str(d.get("@id"));
			if (!out.open.add(id)) continue;
			int middle = out.set.size();
			gather(d, out, depth + 1);
			out.open.remove(id);
			if (depend(out.set.subList(start, middle), out.set.subList(middle, out.set.size()))) out.conditional = true;
		}
		if (typed) typedBy.removeLast();
	}

	/**
	 * Whether an assignment reaches another element through a parameter or reference of its action
	 * (`in ref p : P; assign p.x := 4`), or through the variable of a `for`. Not for the action's own attributes and parts.
	 */
	private boolean throughParameter(Map<String, Object> assignment) {
		Map<String, Object> to = get(firstRef(assignment.get("referent")));
		Map<String, Object> through = get(firstRef(assignment.get("targetArgument")));
		Map<String, Object> from = null;
		if (through != null) {
			for (int i = 0; i < 12 && through != null && "FeatureChainExpression".equals(type(through)); i++) {
				List<Map<String, Object>> args = all(through.get("argument"));
				Map<String, Object> next = args.isEmpty() ? null : args.get(0);
				for (Map<String, Object> f : next == null ? all(through.get("ownedFeature")) : List.<Map<String, Object>>of()) {
					if (next == null) next = value(f);
				}
				through = next;
			}
			if (through != null) from = get(firstRef(through.get("referent")));
		}
		if (from == null) from = to != null && asList(to.get("chainingFeature")).size() > 1 ? to : null;
		if (from == null) return false;
		List<?> chain = asList(from.get("chainingFeature"));
		Map<String, Object> root = chain.isEmpty() ? from : get(chain.get(0));
		Map<String, Object> owner = root == null ? null : get(firstRef(root.get("owner")));
		if (owner == null || !PARAMETER_OWNERS.contains(type(owner))) return false;
		return root.get("direction") != null
				|| (!"AttributeUsage".equals(type(root)) && Boolean.TRUE.equals(root.get("isReference")));
	}

	/** Whether the order of two lists of assignments matters: one sets what the other sets or reads. */
	private static boolean depend(List<Map<String, Object>> a, List<Map<String, Object>> b) {
		if (a.isEmpty() || b.isEmpty()) return false;
		return meets(a, b) || meets(b, a);
	}

	private static boolean meets(List<Map<String, Object>> a, List<Map<String, Object>> b) {
		Set<Object> targets = new HashSet<>();
		for (Map<String, Object> one : a) targets.add(one.get("target"));
		for (Map<String, Object> one : b) {
			if (targets.contains(one.get("target")) || String.valueOf(one.get("target")).contains(UNKNOWN) || reads(one.get("value"), targets)) return true;
		}
		return false;
	}

	private static boolean reads(Object tree, Set<Object> names) {
		Map<String, Object> t = asMap(tree);
		return t != null && (names.contains(t.get("ad")) || reads(t.get("a"), names) || reads(t.get("b"), names));
	}

	/** An action typed by a definition: its name and the ids of that definition and those it specializes. */
	private record Typed(String name, Set<String> definitions) { }

	/** The typed actions being read, outermost first. */
	private final ArrayDeque<Typed> typedBy = new ArrayDeque<>();

	private Typed typed(Map<String, Object> usage, Map<String, Object> definition) {
		Set<String> ids = new HashSet<>();
		closure(definition, ids);
		String own = str(usage.get("declaredName"));
		return new Typed(own != null && !own.isEmpty() ? own : String.valueOf(nameOf(definition)), ids);
	}

	private void closure(Map<String, Object> definition, Set<String> ids) {
		if (!ids.add(str(definition.get("@id")))) return;
		for (Map<String, Object> g : generals(definition)) closure(g, ids);
	}

	/** The action definitions this one specializes. */
	private List<Map<String, Object>> generals(Map<String, Object> definition) {
		List<Map<String, Object>> out = new ArrayList<>();
		for (Map<String, Object> r : all(definition.get("ownedSubclassification"))) {
			for (Map<String, Object> g : all(r.get("superclassifier"))) if ("ActionDefinition".equals(type(g))) out.add(g);
		}
		return out;
	}

	/**
	 * The path of a name written in an action definition. The definition's own attributes and parameters are those of
	 * the action it types (`ilk.sure`): the bare name could be read as an attribute of the part.
	 */
	private String local(Object ref, String path) {
		if (typedBy.isEmpty() || path == null) return path;
		Map<String, Object> el = get(ref);
		if (el == null) return path;
		List<?> chain = asList(el.get("chainingFeature"));
		Map<String, Object> x = chain.isEmpty() ? el : get(chain.get(0));
		for (int i = 0; i < 24 && x != null; i++) {
			x = get(firstRef(x.get("owner")));
			if (x == null || "PartDefinition".equals(type(x))) return path;
			if (!"ActionDefinition".equals(type(x))) continue;
			// the innermost action of that definition: a step may set a name of the definition it is written in
			List<String> names = new ArrayList<>();
			int length = 0;
			for (Typed t : typedBy) {
				names.add(t.name());
				if (t.definitions().contains(str(x.get("@id")))) length = names.size();
			}
			return length == 0 ? path : String.join(".", names.subList(0, length)) + "." + path;
		}
		return path;
	}

	/**
	 * Puts the assignments of an action at `assignsKey`. When some depend on a condition (or on an unknown order) none of its values is
	 * certain afterwards: then only the names of all its targets are put, at `conditionalKey`, once each. The same when
	 * one is set through a parameter; the unknown name `…` then ends the list: any value may have changed.
	 */
	private Assigned putAssigns(Map<String, Object> to, String assignsKey, String conditionalKey, Map<String, Object> a) {
		Assigned found = new Assigned();
		gather(a, found, 0);
		if (found.set.isEmpty()) return found;
		if (!found.conditional && !found.elsewhere) {
			to.put(assignsKey, found.set);
			return found;
		}
		Set<String> targets = new LinkedHashSet<>();
		for (Map<String, Object> one : found.set) targets.add(String.valueOf(one.get("target")));
		if (found.elsewhere) targets.add(UNKNOWN);
		to.put(conditionalKey, new ArrayList<>(targets));
		return found;
	}

	// ── the inside of entry, do, exit and effect ─────────────────────────────

	/** Where the steps of an action are written, and the typed actions passed on the way there. */
	private record Body(Map<String, Object> element, List<Typed> through) { }

	/** The bodies an action runs: its own, that of the action it refers to, those of its definition and what that specializes. */
	private void bodies(Map<String, Object> a, List<Typed> through, List<Body> out, Set<String> open) {
		if (a == null || !open.add(str(a.get("@id")))) return;
		Map<String, Object> rs = get(firstRef(a.get("ownedReferenceSubsetting")));
		if (rs != null) {
			Map<String, Object> to = get(firstRef(rs.get("referencedFeature")));
			if (to != null && ACTION_TYPES.contains(type(to))) bodies(to, through, out, open);
			return;
		}
		boolean definition = "ActionDefinition".equals(type(a));
		Map<String, Object> d = definition ? null : definitionOf(a, "action");
		List<Typed> inside = through;
		if (d != null) {
			inside = new ArrayList<>(through);
			inside.add(typed(a, d));
		}
		if (CONTROL_ACTIONS.containsKey(type(a)) || hasBody(a)) out.add(new Body(a, inside));
		if (d != null) bodies(d, inside, out, open);
		if (definition) for (Map<String, Object> g : generals(a)) bodies(g, inside, out, open);
	}

	/** Set while a block is read when some of its steps could not be put in it. */
	private boolean incomplete;

	/**
	 * Assignments of entry, do, exit or effect and, when they are conditional, the steps of the action as a block
	 * (`<key>Block`, ids `<owner>.<key>.…`): what decides can then be followed. No block when it would not tell all:
	 * something is set through a parameter or under an unknown name, a condition cannot be read, or the steps are in
	 * more than one place (own body and definition), whose order the model does not give.
	 */
	private void putAction(Map<String, Object> to, String key, Map<String, Object> a) {
		Assigned found = putAssigns(to, key + "Assigns", key + "Conditional", a);
		if (!found.conditional || found.elsewhere || found.set.isEmpty()) return;
		for (Map<String, Object> one : found.set) if (String.valueOf(one.get("target")).contains(UNKNOWN)) return;
		List<Body> bodies = new ArrayList<>();
		bodies(a, List.of(), bodies, new HashSet<>());
		if (bodies.size() != 1) return;
		Body body = bodies.get(0);
		incomplete = false;
		typedBy.addAll(body.through());
		Set<String> open = new HashSet<>();
		open.add(str(body.element().get("@id")));
		Map<String, Object> block = steps(body.element(), to.get("id") + "." + key + ".", 0, open);
		for (int i = 0; i < body.through().size(); i++) typedBy.removeLast();
		if (!incomplete && settle(block)) to.put(key + "Block", block);
	}

	/**
	 * Clears `initial` where some step is not reached from it (their order is not in the model), in inner blocks too.
	 * False when a condition or trigger could not be read.
	 */
	@SuppressWarnings("unchecked")
	private static boolean settle(Map<String, Object> block) {
		List<Map<String, Object>> nodes = (List<Map<String, Object>>) block.get("nodes");
		List<Map<String, Object>> edges = (List<Map<String, Object>>) block.get("edges");
		for (Map<String, Object> n : nodes) {
			if (unread(n, "condition") || unread(n, "until") || unread(n, "sequence")) return false;
			Map<String, Object> inner = asMap(n.get("blocks"));
			if (inner != null) for (Object b : inner.values()) if (!settle(asMap(b))) return false;
		}
		for (Map<String, Object> e : edges) if (unread(e, "guard") || unread(e, "trigger")) return false;
		Set<Object> reached = new HashSet<>();
		ArrayDeque<Object> next = new ArrayDeque<>();
		if (block.get("initial") != null) next.add(block.get("initial"));
		while (!next.isEmpty()) {
			Object id = next.remove();
			if (!reached.add(id)) continue;
			for (Map<String, Object> e : edges) if (id.equals(e.get("from"))) next.add(e.get("to"));
		}
		if (reached.size() < nodes.size()) block.put("initial", null);
		return true;
	}

	private static boolean unread(Map<String, Object> m, String key) {
		return m.get(key) != null && m.get(key).toString().contains(UNKNOWN);
	}

	private String assignTarget(Map<String, Object> a) {
		String target = local(firstRef(a.get("referent")), featurePath(firstRef(a.get("referent"))));
		if (target == null) target = UNKNOWN;
		Map<String, Object> owner = get(firstRef(a.get("targetArgument")));
		if (owner != null && !target.contains(".")) target = expr(owner, 0) + "." + target;
		return target;
	}

	/** The right side of `and`, `or`, `implies`: a reference to an expression it owns itself. */
	private Map<String, Object> wrapped(Map<String, Object> e) {
		if (!"FeatureReferenceExpression".equals(type(e))) return null;
		Map<String, Object> r = get(firstRef(e.get("referent")));
		String t = r == null ? null : type(r);
		return t != null && (t.endsWith("Expression") || t.startsWith("Literal")) ? r : null;
	}

	/** Without `argument`: the expression bound to the first parameter (the source of a chain expression). */
	private String operand(Map<String, Object> e, int depth) {
		for (Map<String, Object> f : all(e.get("ownedFeature"))) {
			Map<String, Object> v = value(f);
			if (v != null) return expr(v, depth + 1);
		}
		return UNKNOWN;
	}

	// ── action and trigger text ──────────────────────────────────────────────

	private String actionText(Map<String, Object> a) {
		if (a == null) return null;
		String t = type(a);
		if ("SendActionUsage".equals(t)) {
			Map<String, Object> payload = get(firstRef(a.get("payloadArgument")));
			Map<String, Object> to = get(firstRef(a.get("receiverArgument")));
			Map<String, Object> via = get(firstRef(a.get("senderArgument")));
			String out = "send " + (payload != null ? expr(payload, 0) : UNKNOWN);
			out += via != null ? " via " + expr(via, 0) : "";
			return out + (to != null ? " to " + expr(to, 0) : "");
		}
		if ("AssignmentActionUsage".equals(t)) {
			Map<String, Object> v = get(firstRef(a.get("valueExpression")));
			return "assign " + assignTarget(a) + " := " + (v != null ? expr(v, 0) : UNKNOWN);
		}
		Map<String, Object> rs = get(firstRef(a.get("ownedReferenceSubsetting")));
		if (rs != null) return featurePath(firstRef(rs.get("referencedFeature")));
		Object dn = a.get("declaredName");
		if (dn != null && !dn.toString().isEmpty()) return dn.toString();
		List<String> nested = new ArrayList<>();
		for (Map<String, Object> x : all(a.get("ownedFeature"))) {
			if (ACTION_TYPES.contains(type(x))) {
				String s = actionText(x);
				if (s != null) nested.add(s);   // Python: any(nested) -> join of the truthy ones
			}
		}
		nested.removeIf(String::isEmpty);
		if (!nested.isEmpty()) return String.join("; ", nested);
		for (Map<String, Object> d : all(a.get("actionDefinition"))) return nameOf(d);
		return null;
	}

	private String triggerText(Map<String, Object> a) {
		if (a == null) return null;
		Map<String, Object> p = get(firstRef(a.get("payloadParameter")));
		Map<String, Object> v = value(p);
		if (v != null) return expr(v, 0);
		String name;
		List<Map<String, Object>> types = p != null && p.get("type") != null ? all(p.get("type")) : List.of();
		if (!types.isEmpty()) name = nameOf(types.get(0));
		else name = p == null ? null : (p.get("declaredName") != null ? p.get("declaredName").toString() : null);
		Map<String, Object> port = get(firstRef(a.get("receiverArgument")));
		if (name == null) return UNKNOWN;
		return port != null ? name + " via " + expr(port, 0) : name;
	}

	// ── flow ─────────────────────────────────────────────────────────────────

	private Map<String, Object> definitionOf(Map<String, Object> usage, String kind) {
		String[] keys = "state".equals(kind) ? new String[] { "stateDefinition", "actionDefinition", "definition" }
				: new String[] { "actionDefinition", "definition" };
		String want = "state".equals(kind) ? "StateDefinition" : "ActionDefinition";
		for (String k : keys) {
			for (Map<String, Object> d : all(usage.get(k))) if (want.equals(type(d))) return d;
		}
		return null;
	}

	private boolean hasBody(Map<String, Object> el) {
		for (Map<String, Object> m : all(el.get("ownedFeature"))) if (BODY_TYPES.contains(type(m))) return true;
		return false;
	}

	/** The flow of an element of the model (null when its JSON could not be made). */
	Map<String, Object> flow(Element usage) {
		Map<String, Object> u = byId(usage.getElementId());
		if (u == null) return null;
		return flow(u);
	}

	private Map<String, Object> flow(Map<String, Object> usage) {
		String kind = STATE_TYPES.contains(type(usage)) ? "state" : "action";
		Map<String, Object> target = usage;
		Map<String, Object> rs = get(firstRef(usage.get("ownedReferenceSubsetting")));
		if (rs != null && !hasBody(usage)) {
			Map<String, Object> t = get(firstRef(rs.get("referencedFeature")));
			if (t != null) target = t;
		}
		Map<String, Object> d = definitionOf(target, kind);
		Map<String, Object> body = hasBody(target) || d == null ? target : d;
		String doc = null;
		List<Map<String, Object>> docs = all(body.get("documentation"));
		if (!docs.isEmpty() && docs.get(0).get("body") != null && !docs.get(0).get("body").toString().isEmpty()) {
			doc = String.join(" ", docs.get(0).get("body").toString().strip().split("\\s+"));
		}
		Map<String, Object> out = new LinkedHashMap<>();
		String n = nameOf(usage);
		out.put("name", n != null ? n : nameOf(target));
		out.put("kind", kind);
		out.put("definition", nameOf(d));
		out.put("doc", doc);
		out.put("initial", null);
		out.put("parallel", false);
		List<Map<String, Object>> nodes = new ArrayList<>(), edges = new ArrayList<>();
		out.put("nodes", nodes);
		out.put("edges", edges);
		Map<String, String> ids = new HashMap<>();
		Set<String> open = new HashSet<>();
		open.add(str(body.get("@id")));
		out.put("initial", read(body, kind, nodes, edges, ids, null, "", 0, open));
		out.put("parallel", Boolean.TRUE.equals(body.get("isParallel")));
		return out;
	}

	/** Adds text and, when it has that form, the tree of an expression. */
	private void putExpr(Map<String, Object> node, String key, Object ref) {
		Map<String, Object> e = get(firstRef(ref));
		if (e == null) return;
		node.put(key, expr(e, 0));
		Map<String, Object> t = tree(e, 0);
		if (t != null) node.put(key + "Expr", t);
	}

	/** An `if` or loop: what decides, and the flows of its branches or body. */
	private void control(Map<String, Object> node, Map<String, Object> m, String control, int depth, Set<String> open) {
		node.put("control", control);
		Map<String, Object> blocks = new LinkedHashMap<>();
		String nid = str(node.get("id"));
		if ("if".equals(control)) {
			putExpr(node, "condition", m.get("ifArgument"));
			block(blocks, "then", m.get("thenAction"), nid, depth, open);
			block(blocks, "else", m.get("elseAction"), nid, depth, open);
		} else {
			if ("for".equals(control)) {
				Map<String, Object> variable = get(firstRef(m.get("loopVariable")));
				if (variable != null) node.put("variable", nameOf(variable));
				putExpr(node, "sequence", m.get("seqArgument"));
			} else {
				putExpr(node, "condition", m.get("whileArgument"));
				putExpr(node, "until", m.get("untilArgument"));
			}
			block(blocks, "body", m.get("bodyAction"), nid, depth, open);
		}
		node.put("blocks", blocks);
	}

	/**
	 * One branch or body as a flow of its own; node and edge ids start with the control node's id. `else if` is a
	 * block with one `if` node. A body typed by an action definition that is being read already is left out.
	 */
	private void block(Map<String, Object> blocks, String key, Object ref, String nid, int depth, Set<String> open) {
		Map<String, Object> action = get(firstRef(ref));
		if (action == null) return;
		Map<String, Object> body = action, d = definitionOf(action, "action");
		if (!CONTROL_ACTIONS.containsKey(type(action))) {
			List<Body> written = new ArrayList<>();
			bodies(action, List.of(), written, new HashSet<>());
			if (!hasBody(action) && d != null && hasBody(d)) body = d;
			if (written.size() > 1 || (written.size() == 1 && written.get(0).element() != body)) incomplete = true;
			if (!open.add(str(body.get("@id")))) {
				incomplete = true;
				return;
			}
		}
		if (d != null) typedBy.addLast(typed(action, d));
		blocks.put(key, steps(body, nid + "." + key + ".", depth, open));
		if (d != null) typedBy.removeLast();
		if (!CONTROL_ACTIONS.containsKey(type(action))) open.remove(str(body.get("@id")));
	}

	/** The steps of a body as a block; an `if` or a loop is a block of that one node. */
	private Map<String, Object> steps(Map<String, Object> body, String prefix, int depth, Set<String> open) {
		List<Map<String, Object>> nodes = new ArrayList<>(), edges = new ArrayList<>();
		String initial;
		if (CONTROL_ACTIONS.containsKey(type(body))) {
			String text = str(body.get("declaredName"));
			initial = prefix + (text != null && !text.isEmpty() ? text : "action1");
			Map<String, Object> node = new LinkedHashMap<>();
			node.put("id", initial);
			String label = actionText(body);
			node.put("name", label != null && !label.isEmpty() ? label : "action");
			node.put("kind", "action");
			node.put("type", nameOf(definitionOf(body, "action")));
			node.put("parent", null);
			control(node, body, CONTROL_ACTIONS.get(type(body)), depth, open);
			nodes.add(node);
		} else {
			initial = read(body, "action", nodes, edges, new HashMap<>(), null, prefix, depth, open);
		}
		Map<String, Object> out = new LinkedHashMap<>();
		out.put("initial", initial);
		out.put("nodes", nodes);
		out.put("edges", edges);
		return out;
	}

	/** `prefix` starts the ids of this body's nodes; `open`: the bodies being read, so that none contains itself. */
	private String read(Map<String, Object> body, String kind, List<Map<String, Object>> nodes,
			List<Map<String, Object>> edges, Map<String, String> ids, String parent, String prefix, int depth,
			Set<String> open) {
		List<Map<String, Object>> members = all(body.get("ownedFeature"));
		Set<String> special = new HashSet<>();
		for (String k : new String[] { "entryAction", "doAction", "exitAction" }) {
			Map<String, Object> x = get(firstRef(body.get(k)));
			if (x != null) special.add(str(x.get("@id")));
		}
		for (Map<String, Object> m : members) {
			String t = type(m);
			if (special.contains(str(m.get("@id")))) continue;
			String nk;
			if (STATE_TYPES.contains(t)) nk = "state";
			else if (CONTROL.containsKey(t)) nk = CONTROL.get(t);
			else if (ACTION_TYPES.contains(t) && "action".equals(kind)) nk = "action";
			else continue;
			String nm = nameOf(m);
			String base = prefix + (nm != null ? nm : nk + (nodes.size() + 1));
			String nid = base;
			int i = 2;
			while (hasNode(nodes, nid)) {
				nid = base + "~" + i;
				i++;
			}
			ids.put(str(m.get("@id")), nid);
			Map<String, Object> d = ("state".equals(nk) || "action".equals(nk)) ? definitionOf(m, nk) : null;
			Map<String, Object> node = new LinkedHashMap<>();
			node.put("id", nid);
			String label = nm != null ? nm : actionText(m);
			node.put("name", label != null && !label.isEmpty() ? label : nk);
			node.put("kind", nk);
			node.put("type", nameOf(d));
			node.put("parent", parent);
			if ("state".equals(nk)) {
				String[][] parts = { { "entry", "entryAction" }, { "do", "doAction" }, { "exit", "exitAction" } };
				for (String[] p : parts) {
					Map<String, Object> part = get(firstRef(m.get(p[1])));
					String text = actionText(part);
					if (text != null && !text.isEmpty()) node.put(p[0], text);
					putAction(node, p[0], part);
				}
			}
			if ("action".equals(nk)) {
				if (CONTROL_ACTIONS.containsKey(t)) {
					control(node, m, CONTROL_ACTIONS.get(t), depth, open);
				} else {
					putAssigns(node, "assigns", "conditional", m);
				}
			}
			nodes.add(node);
			if ("state".equals(nk) && depth < MAX_DEPTH) {
				Map<String, Object> inner = hasBody(m) ? m : d;
				if (inner != null && inner != body && hasBody(inner)) {
					String start = read(inner, kind, nodes, edges, ids, nid, nid + ".", depth + 1, open);
					if (start != null) node.put("initial", start);
					if (Boolean.TRUE.equals(inner.get("isParallel"))) node.put("parallel", true);
				}
			}
		}
		String initial = null;
		for (Map<String, Object> m : members) {
			String t = type(m);
			if ("SuccessionAsUsage".equals(t)) {
				String[] ends = ends(m);
				if (ends[0] != null && special.contains(ends[0]) && "state".equals(kind)) {
					if (ids.get(ends[1]) != null) initial = ids.get(ends[1]);
					continue;
				}
				edge(nodes, edges, ids, prefix, parent, m, ends[0], ends[1], kind);
			} else if ("TransitionUsage".equals(t)) {
				String[] ends = ends(m);
				edge(nodes, edges, ids, prefix, parent, m, ends[0], ends[1], kind);
			}
		}
		if ("action".equals(kind)) {
			List<String> own = new ArrayList<>();
			for (Map<String, Object> n : nodes) if (Objects_equals(n.get("parent"), parent)) own.add(str(n.get("id")));
			String start = prefix + "start";
			if (own.contains(start)) return start;
			Set<String> targets = new HashSet<>();
			for (Map<String, Object> e : edges) targets.add(str(e.get("to")));
			List<String> heads = new ArrayList<>();
			for (String n : own) if (!targets.contains(n)) heads.add(n);
			// Python: `heads[0] if heads and len(heads) < len(own) or len(own) == 1 else None`
			boolean ok = (!heads.isEmpty() && heads.size() < own.size()) || own.size() == 1;
			return ok ? (heads.isEmpty() ? null : heads.get(0)) : null;
		}
		return initial;
	}

	private static boolean Objects_equals(Object a, Object b) {
		return a == null ? b == null : a.equals(b);
	}

	private static boolean hasNode(List<Map<String, Object>> nodes, String id) {
		for (Map<String, Object> n : nodes) if (id.equals(n.get("id"))) return true;
		return false;
	}

	private String[] ends(Map<String, Object> m) {
		Map<String, Object> a = asMap(firstRef(m.get("source"))), b = asMap(firstRef(m.get("target")));
		return new String[] { a == null ? null : str(a.get("@id")), b == null ? null : str(b.get("@id")) };
	}

	/** An end that is not in this flow means the library's `start` (source) or `done` (target) of an action. */
	private void edge(List<Map<String, Object>> nodes, List<Map<String, Object>> edges, Map<String, String> ids,
			String prefix, String parent, Map<String, Object> m, String src, String dst, String kind) {
		String a = src == null ? null : ids.get(src), b = dst == null ? null : ids.get(dst);
		if ("action".equals(kind)) {
			if (a == null && src != null && byId(src) == null) a = virtual(nodes, prefix, parent, "start");
			if (b == null && dst != null && byId(dst) == null) b = virtual(nodes, prefix, parent, "done");
		}
		if (a == null || b == null) return;
		Map<String, Object> trig = get(firstRef(m.get("triggerAction")));
		Map<String, Object> guard = get(firstRef(m.get("guardExpression")));
		Map<String, Object> effect = get(firstRef(m.get("effectAction")));
		Map<String, Object> e = new LinkedHashMap<>();
		e.put("id", (parent == null ? prefix : "") + "e" + (edges.size() + 1));
		e.put("name", m.get("declaredName"));
		e.put("from", a);
		e.put("to", b);
		e.put("trigger", triggerText(trig));
		e.put("guard", guard != null ? expr(guard, 0) : null);
		e.put("effect", actionText(effect));
		Map<String, Object> guardTree = guard != null ? tree(guard, 0) : null;
		if (guardTree != null) e.put("guardExpr", guardTree);
		putAction(e, "effect", effect);
		edges.add(e);
	}

	private static String virtual(List<Map<String, Object>> nodes, String prefix, String parent, String kind) {
		String nid = prefix + kind;
		if (!hasNode(nodes, nid)) {
			Map<String, Object> n = new LinkedHashMap<>();
			n.put("id", nid);
			n.put("name", kind);
			n.put("kind", kind);
			n.put("type", null);
			n.put("parent", parent);
			nodes.add(n);
		}
		return nid;
	}
}

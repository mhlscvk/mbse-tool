/*
 * Systemodel sysml-pilot service: a loopback-only HTTP wrapper around the
 * OMG SysML v2 Pilot Implementation (jupyter-sysml-kernel 0.63.1, used
 * unmodified, EPL-2.0).
 *
 *   GET  /health  -> {status: loading|ok, pilotVersion, idScheme, heapUsedMb, requests}
 *   POST /parse   -> body {namespace: uuid, files: [{name, content}], issuesOnly?: boolean, locate?: [id]}
 *                    response: see ModelExporter.run (issuesOnly: diagnostics only, no elements;
 *                    locate: the source ranges of those elements instead of the elements;
 *                    view: true | {projectId, commitId}: the engineering view instead (ViewExporter,
 *                    sozlesme/gorunum/v1), plus status, files, issues)
 *   POST /library/elements -> body {ids: [uuid, ...]} (at most MAX_LIBRARY_IDS)
 *                    response {pilotVersion, elements: [LibraryIndex.summary], missing: [id]}:
 *                    standard library elements referenced from commits (see LibraryIndex)
 *
 * Security: binds 127.0.0.1 only, rejects proxied requests (X-Forwarded-For /
 * X-Real-IP), and requires x-internal-token when a token is configured
 * (INTERNAL_API_TOKEN env, else read from PILOT_ENV_FILE, default
 * ../api-server/.env).
 *
 * Env: PILOT_PORT (3004), PILOT_LIBRARY (lib/sysml.library).
 */
package com.systemodel.pilot;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.OutputStreamWriter;
import java.io.Writer;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicLong;

import org.omg.sysml.interactive.SysMLInteractive;

import com.google.gson.Gson;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.stream.JsonWriter;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;

public final class PilotServer {

	/** Pinned pilot version (conda-forge jupyter-sysml-kernel). */
	static final String PILOT_VERSION = "0.63.1";

	static final int MAX_BODY_BYTES = 60 * 1024 * 1024;
	static final int MAX_FILES = 200;
	static final int MAX_LIBRARY_IDS = 1000;
	static final int MAX_LOCATE_IDS = 1000;

	private static volatile SysMLInteractive pilot;
	private static volatile String loadError;
	/** Set when the library canary fails after a request; the process then exits for PM2 to restart it. */
	private static volatile boolean libraryLost;
	/** Library elements by id; built from the resources present right after the library load. */
	private static volatile LibraryIndex libraryIndex;
	/**
	 * The pilot is not thread-safe: one request at a time. A fast request (engineering view, library
	 * lookup) goes before the full exports that are waiting, so a view never queues behind a long
	 * export that has not started yet; it only waits for the one that is running.
	 */
	static final class Gate {
		private boolean busy;
		private int fastWaiting;

		synchronized void enter(boolean fast) {
			if (fast) fastWaiting++;
			boolean interrupted = false;
			try {
				while (busy || (!fast && fastWaiting > 0)) {
					try { wait(); } catch (InterruptedException e) { interrupted = true; }
				}
				busy = true;
			} finally {
				if (fast) fastWaiting--;
				if (interrupted) Thread.currentThread().interrupt();
			}
		}

		synchronized void leave() {
			busy = false;
			notifyAll();
		}
	}

	private static final Gate PARSE_GATE = new Gate();
	private static final AtomicLong requests = new AtomicLong();
	private static final Gson gson = new Gson();
	private static final Gson gsonNulls = new com.google.gson.GsonBuilder().serializeNulls().create();
	private static String token;

	public static void main(String[] args) throws IOException {
		int port = Integer.parseInt(env("PILOT_PORT", "3004"));
		String library = env("PILOT_LIBRARY", "lib/sysml.library");
		token = loadToken();

		HttpServer server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), port), 16);
		server.setExecutor(Executors.newFixedThreadPool(4));
		server.createContext("/health", PilotServer::health);
		server.createContext("/parse", PilotServer::parse);
		server.createContext("/library/elements", PilotServer::libraryElements);
		server.start();
		System.out.println("[sysml-pilot] listening on 127.0.0.1:" + port + " (pilot " + PILOT_VERSION
				+ ", token " + (token == null ? "not set" : "required") + ")");

		// Library load takes several seconds; /health reports "loading" meanwhile.
		long t0 = System.nanoTime();
		try {
			SysMLInteractive si = SysMLInteractive.getInstance();
			// Absolute path: a relative one becomes a relative EMF URI whose %20-encoded
			// spaces ("Kernel Libraries") are not decoded when the file is opened.
			si.loadLibrary(new java.io.File(library).getAbsolutePath() + java.io.File.separator);
			LibraryIndex index = new LibraryIndex(new ArrayList<>(si.getResourceSet().getResources()));
			libraryIndex = index;
			pilot = si;
			System.out.println("[sysml-pilot] library loaded in " + (System.nanoTime() - t0) / 1_000_000 + " ms");
			// Warm the library index (~15 s) in the background, so the first lookup does not wait.
			Thread warm = new Thread(() -> {
				long t1 = System.nanoTime();
				PARSE_GATE.enter(false);
				try {
					int n = index.size();
					System.out.println("[sysml-pilot] library index: " + n + " elements in "
							+ (System.nanoTime() - t1) / 1_000_000 + " ms");
				} finally {
					PARSE_GATE.leave();
				}
				if (!"0".equals(env("PILOT_WARMUP", "1"))) warmUp(si);
			}, "library-index");
			warm.setDaemon(true);
			warm.start();
		} catch (Throwable t) {
			loadError = t.toString();
			System.err.println("[sysml-pilot] library load failed: " + t);
		}
	}

	/** See {@link Warmup}. Same thread as the library index warm-up, after it. */
	private static void warmUp(SysMLInteractive si) {
		Warmup.run(si, () -> requests.get() > 0 || libraryLost, step -> {
			PARSE_GATE.enter(false);
			try {
				if (requests.get() > 0) return;
				step.run();
				if (!ModelExporter.libraryIntact(si)) restartAfterLibraryLoss();
			} finally {
				PARSE_GATE.leave();
			}
		});
	}

	// ── Handlers ────────────────────────────────────────────────────────────

	private static void health(HttpExchange ex) throws IOException {
		try (ex) {
			if (!"GET".equals(ex.getRequestMethod())) { send(ex, 405, error("Method not allowed")); return; }
			JsonObject o = new JsonObject();
			o.addProperty("status", loadError != null || libraryLost ? "error" : pilot == null ? "loading" : "ok");
			o.addProperty("pilotVersion", PILOT_VERSION);
			o.addProperty("idScheme", StableIds.SCHEME);
			Runtime rt = Runtime.getRuntime();
			o.addProperty("heapUsedMb", (rt.totalMemory() - rt.freeMemory()) / 1_048_576);
			o.addProperty("heapMaxMb", rt.maxMemory() / 1_048_576);
			o.addProperty("requests", requests.get());
			if (loadError != null) o.addProperty("error", loadError);
			if (libraryLost) o.addProperty("error", "standard library lost from the index; restarting");
			send(ex, loadError != null || libraryLost ? 503 : 200, o);
		}
	}

	private static void parse(HttpExchange ex) throws IOException {
		try (ex) {
			if (!"POST".equals(ex.getRequestMethod())) { send(ex, 405, error("Method not allowed")); return; }
			if (ex.getRequestHeaders().containsKey("X-forwarded-for") || ex.getRequestHeaders().containsKey("X-real-ip")) {
				send(ex, 403, error("Forbidden")); return;
			}
			if (token != null && !constantTimeEquals(token, ex.getRequestHeaders().getFirst("x-internal-token"))) {
				send(ex, 401, error("Unauthorized")); return;
			}
			SysMLInteractive si = pilot;
			if (libraryLost) { send(ex, 503, error("Pilot is restarting")); return; }
			if (si == null) { send(ex, 503, error(loadError != null ? "Pilot failed to load" : "Pilot is loading")); return; }

			byte[] body = readLimited(ex.getRequestBody());
			if (body == null) { send(ex, 413, error("Request too large")); return; }

			UUID namespace;
			boolean issuesOnly;
			boolean view = false, references = false;
			String viewProject = "", viewCommit = "";
			Set<String> locate = null;
			List<ModelExporter.InputFile> files = new ArrayList<>();
			try {
				JsonObject req = gson.fromJson(new String(body, StandardCharsets.UTF_8), JsonObject.class);
				namespace = UUID.fromString(req.get("namespace").getAsString());
				issuesOnly = req.has("issuesOnly") && req.get("issuesOnly").getAsBoolean();
				if (req.has("view") && !req.get("view").isJsonNull()) {
					// view: true, or {projectId, commitId} echoed into the view (see ViewExporter)
					JsonElement v = req.get("view");
					if (v.isJsonObject()) {
						JsonObject vo = v.getAsJsonObject();
						if (vo.has("projectId")) viewProject = vo.get("projectId").getAsString();
						if (vo.has("commitId")) viewCommit = vo.get("commitId").getAsString();
						view = true;
					} else {
						view = v.getAsBoolean();
					}
					if (view && (issuesOnly || req.has("locate"))) throw new IllegalArgumentException("view");
				}
				references = req.has("references") && req.get("references").getAsBoolean();
				if (references && (view || issuesOnly || req.has("locate"))) throw new IllegalArgumentException("references");
				if (req.has("locate")) {
					JsonArray ids = req.getAsJsonArray("locate");
					if (ids.size() > MAX_LOCATE_IDS || issuesOnly) throw new IllegalArgumentException("locate");
					locate = new HashSet<>();
					for (JsonElement id : ids) locate.add(id.getAsString());
				}
				JsonArray arr = req.getAsJsonArray("files");
				if (arr == null || arr.size() > MAX_FILES) throw new IllegalArgumentException("files");
				for (JsonElement el : arr) {
					JsonObject f = el.getAsJsonObject();
					files.add(new ModelExporter.InputFile(f.get("name").getAsString(), f.get("content").getAsString()));
				}
			} catch (RuntimeException bad) {
				send(ex, 400, error("Expected {namespace: uuid, files: [{name, content}]} (at most " + MAX_FILES + " files)"));
				return;
			}

			requests.incrementAndGet();
			if (view || references) {
				byte[] bytes = null;
				PARSE_GATE.enter(true); // the pilot is not thread-safe; a view goes before waiting exports
				try {
					try {
						ModelExporter exporter = new ModelExporter(si);
						bytes = gsonNulls.toJson(references ? exporter.references(files, PILOT_VERSION)
								: exporter.view(namespace, files, PILOT_VERSION, viewProject, viewCommit))
								.getBytes(StandardCharsets.UTF_8);
					} catch (Throwable t) {
						System.err.println("[sysml-pilot] " + (references ? "references" : "view") + " failed: " + t);
					}
					if (!ModelExporter.libraryIntact(si)) restartAfterLibraryLoss();
				} finally {
					PARSE_GATE.leave();
				}
				if (bytes == null) {
					send(ex, 500, error(references ? "References failed" : "View failed"));
					return;
				}
				ex.getResponseHeaders().set("content-type", "application/json; charset=utf-8");
				ex.sendResponseHeaders(200, bytes.length);
				try (OutputStream os = ex.getResponseBody()) {
					os.write(bytes);
				}
				return;
			}
			PARSE_GATE.enter(false); // the pilot is not thread-safe
			try {
				ex.getResponseHeaders().set("content-type", "application/json; charset=utf-8");
				ex.sendResponseHeaders(200, 0); // chunked: elements are streamed
				try (Writer w = new OutputStreamWriter(ex.getResponseBody(), StandardCharsets.UTF_8);
						JsonWriter jw = new JsonWriter(w)) {
					new ModelExporter(si).run(namespace, files, jw, PILOT_VERSION, issuesOnly, locate);
				} catch (Throwable t) {
					// Headers are already sent: the truncated body is rejected by the client as invalid JSON.
					System.err.println("[sysml-pilot] parse failed: " + t);
				}
				if (!ModelExporter.libraryIntact(si)) restartAfterLibraryLoss();
			} finally {
				PARSE_GATE.leave();
			}
		}
	}

	/** Never answer later requests from a damaged index: exit, PM2 restarts us. */
	private static void restartAfterLibraryLoss() {
		libraryLost = true;
		System.err.println("[sysml-pilot] standard library missing from the index after a request; exiting for restart");
		Thread t = new Thread(() -> {
			try { Thread.sleep(200); } catch (InterruptedException ignored) { }
			System.exit(70);
		});
		t.setDaemon(true);
		t.start();
	}

	private static void libraryElements(HttpExchange ex) throws IOException {
		try (ex) {
			if (!"POST".equals(ex.getRequestMethod())) { send(ex, 405, error("Method not allowed")); return; }
			if (ex.getRequestHeaders().containsKey("X-forwarded-for") || ex.getRequestHeaders().containsKey("X-real-ip")) {
				send(ex, 403, error("Forbidden")); return;
			}
			if (token != null && !constantTimeEquals(token, ex.getRequestHeaders().getFirst("x-internal-token"))) {
				send(ex, 401, error("Unauthorized")); return;
			}
			LibraryIndex index = libraryIndex;
			if (libraryLost) { send(ex, 503, error("Pilot is restarting")); return; }
			if (pilot == null || index == null) { send(ex, 503, error(loadError != null ? "Pilot failed to load" : "Pilot is loading")); return; }

			byte[] body = readLimited(ex.getRequestBody());
			List<String> ids = new ArrayList<>();
			try {
				if (body == null) throw new IllegalArgumentException("too large");
				JsonArray arr = gson.fromJson(new String(body, StandardCharsets.UTF_8), JsonObject.class).getAsJsonArray("ids");
				if (arr == null || arr.size() > MAX_LIBRARY_IDS) throw new IllegalArgumentException("ids");
				for (JsonElement el : arr) ids.add(el.getAsString());
			} catch (RuntimeException bad) {
				send(ex, 400, error("Expected {ids: [uuid, ...]} (at most " + MAX_LIBRARY_IDS + " ids)"));
				return;
			}

			JsonArray elements = new JsonArray();
			JsonArray missing = new JsonArray();
			PARSE_GATE.enter(true); // the pilot is not thread-safe; a lookup is quick and goes first
			try {
				for (String id : ids) {
					org.omg.sysml.lang.sysml.Element e = index.find(id);
					if (e == null) missing.add(id);
					else elements.add(gsonNulls.toJsonTree(LibraryIndex.summary(e)));
				}
			} finally {
				PARSE_GATE.leave();
			}
			JsonObject o = new JsonObject();
			o.addProperty("pilotVersion", PILOT_VERSION);
			o.add("elements", elements);
			o.add("missing", missing);
			byte[] bytes = gsonNulls.toJson(o).getBytes(StandardCharsets.UTF_8);
			ex.getResponseHeaders().set("content-type", "application/json; charset=utf-8");
			ex.sendResponseHeaders(200, bytes.length);
			try (OutputStream os = ex.getResponseBody()) {
				os.write(bytes);
			}
		}
	}

	// ── Helpers ─────────────────────────────────────────────────────────────

	private static void send(HttpExchange ex, int status, JsonObject body) throws IOException {
		byte[] bytes = gson.toJson(body).getBytes(StandardCharsets.UTF_8);
		ex.getResponseHeaders().set("content-type", "application/json; charset=utf-8");
		ex.sendResponseHeaders(status, bytes.length);
		try (OutputStream os = ex.getResponseBody()) {
			os.write(bytes);
		}
	}

	private static JsonObject error(String message) {
		JsonObject o = new JsonObject();
		o.addProperty("error", message);
		return o;
	}

	private static byte[] readLimited(InputStream in) throws IOException {
		byte[] data = in.readNBytes(MAX_BODY_BYTES + 1);
		return data.length > MAX_BODY_BYTES ? null : data;
	}

	private static boolean constantTimeEquals(String expected, String given) {
		if (given == null) return false;
		return MessageDigest.isEqual(expected.getBytes(StandardCharsets.UTF_8), given.getBytes(StandardCharsets.UTF_8));
	}

	private static String env(String name, String fallback) {
		String v = System.getenv(name);
		return v == null || v.isBlank() ? fallback : v;
	}

	/** INTERNAL_API_TOKEN from the environment, else from the api-server .env file. */
	private static String loadToken() {
		String v = System.getenv("INTERNAL_API_TOKEN");
		if (v != null && !v.isBlank()) return v.trim();
		Path file = Path.of(env("PILOT_ENV_FILE", "../api-server/.env"));
		try {
			for (String line : Files.readAllLines(file)) {
				String l = line.trim();
				if (l.startsWith("INTERNAL_API_TOKEN=")) {
					String t = l.substring("INTERNAL_API_TOKEN=".length()).trim();
					if (t.length() >= 2 && (t.startsWith("\"") && t.endsWith("\"") || t.startsWith("'") && t.endsWith("'"))) {
						t = t.substring(1, t.length() - 1);
					}
					return t.isEmpty() ? null : t;
				}
			}
		} catch (IOException ignored) {
			// no env file: token not required (development)
		}
		return null;
	}

}

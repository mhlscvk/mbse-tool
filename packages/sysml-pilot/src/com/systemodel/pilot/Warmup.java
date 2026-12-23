package com.systemodel.pilot;

import java.io.IOException;
import java.io.Writer;
import java.util.List;
import java.util.UUID;
import java.util.function.BooleanSupplier;

import org.omg.sysml.interactive.SysMLInteractive;

import com.google.gson.stream.JsonWriter;

/**
 * The first parses of a fresh JVM take several times longer than later ones (a mid-size project can
 * pass the API's 20 s limit for a write check). After start the pilot therefore reads a small model
 * of its own a few times, the two ways a write check does (issues, view). Not the full export: its
 * first run is by far the slowest, nobody waits for it, and a write would have to wait behind it. One
 * step at a time behind the parse gate, and it stops as soon as a real request arrives, so a request waits for at
 * most one step. Nothing of it stays in the index.
 */
final class Warmup {
	private static final int ROUNDS = 6;
	private static final int PARTS = 4;
	private static final UUID NAMESPACE = UUID.fromString("00000000-0000-4000-8000-000000000001");

	private Warmup() {}

	/** A model with the constructs projects use most: parts, ports, attributes, behavior, requirements. */
	static List<ModelExporter.InputFile> model() {
		StringBuilder s = new StringBuilder("""
				package PilotWarmup {
				  private import ScalarValues::*;
				  private import SI::*;
				  private import ISQ::*;
				  metadata def Tag { attribute code : String; }
				  item def Signal;
				  port def Link { out item signal : Signal; }
				  action def Sense { in item input : Signal; out item output : Signal; }
				""");
		for (int i = 0; i < PARTS; i++) {
			s.append("""
					  part def <'W#'> Unit# {
					    @Tag { code = "W-#"; }
					    attribute mass : MassValue = 12 [kg];
					    attribute label : String = "unit";
					    port a : Link;
					    port b : ~Link;
					    perform action sense : Sense;
					    exhibit state modes { entry; then off; state off; state on; transition first off accept Signal then on; }
					  }
					  requirement def <'R#'> Limit# { subject unit : Unit#; require constraint { unit.mass <= 20 [kg] } }
					  verification def <'V#'> Check# { subject unit : Unit#; objective { verify requirement limit : Limit#; } }
					""".replace("#", Integer.toString(i)));
		}
		s.append("  part def Assembly {\n");
		for (int i = 0; i < PARTS; i++) {
			s.append("    part u# : Unit#;\n    satisfy requirement s# : Limit# by u#;\n".replace("#", Integer.toString(i)));
		}
		for (int i = 1; i < PARTS; i++) {
			s.append("    connect u# .a to u0.b;\n".replace("# ", Integer.toString(i)));
		}
		s.append("    perform action operate { action first_ : Sense; action next_ : Sense; first first_ then next_; }\n");
		s.append("    allocate operate to u0;\n  }\n}\n");
		return List.of(new ModelExporter.InputFile("PilotWarmup.sysml", s.toString()));
	}

	/** Runs the steps until `stop` says so. `gated` runs one step behind the parse gate. */
	static void run(SysMLInteractive si, BooleanSupplier stop, java.util.function.Consumer<Runnable> gated) {
		List<ModelExporter.InputFile> files = model();
		long t0 = System.nanoTime();
		int steps = 0;
		for (int i = 0; i < ROUNDS * 2 && !stop.getAsBoolean(); i++, steps++) {
			boolean view = i % 2 == 1;
			gated.accept(() -> {
				try {
					ModelExporter exporter = new ModelExporter(si);
					if (view) exporter.view(NAMESPACE, files, "warmup", "", "");
					else {
						try (JsonWriter out = new JsonWriter(Writer.nullWriter())) {
							exporter.run(NAMESPACE, files, out, "warmup", true);
						}
					}
				} catch (IOException | RuntimeException e) {
					System.err.println("[sysml-pilot] warm-up step failed: " + e);
				}
			});
		}
		System.out.println("[sysml-pilot] warm-up done: " + steps + " of " + ROUNDS * 2 + " steps in "
				+ (System.nanoTime() - t0) / 1_000_000 + " ms" + (stop.getAsBoolean() ? " (a request arrived)" : ""));
	}
}

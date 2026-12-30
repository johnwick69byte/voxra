const fs = require("fs");
const path = require("path");
const {
  withAndroidManifest,
  withAppBuildGradle,
  withDangerousMod,
  AndroidConfig,
} = require("expo/config-plugins");

const SOURCE = path.join(__dirname, "incoming-call");

function copyTree(from, to) {
  if (!fs.existsSync(from)) return;
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const src = path.join(from, entry.name);
    const dest = path.join(to, entry.name);
    if (entry.isDirectory()) copyTree(src, dest);
    else fs.copyFileSync(src, dest);
  }
}

/**
 * Fails the build when Expo's template no longer has the anchor. Skipping it
 * silently would ship an app whose Accept button does nothing.
 */
function insertAfter(source, anchor, text) {
  if (source.includes(text.trim())) return source;
  if (!source.includes(anchor)) {
    throw new Error(`withIncomingCallScreen: "${anchor}" not found in MainApplication.kt`);
  }
  return source.replace(anchor, anchor + text);
}

function ensureService(application, name, body) {
  const services = (application.service = application.service || []);
  if (!services.some((item) => item.$?.["android:name"] === name)) {
    services.push(body);
  }
}

/**
 * Lock-screen incoming call UI. Copies the native sources into the Android
 * project and replaces the stock Firebase messaging service so a killed app
 * still receives the data-only ring.
 */
const withIncomingCallScreen = (config) => {
  config = withDangerousMod(config, [
    "android",
    async (cfg) => {
      const root = cfg.modRequest.platformProjectRoot;
      const javaDir = path.join(
        root,
        "app",
        "src",
        "main",
        "java",
        "com",
        "simple_talk",
        "app"
      );
      const resDir = path.join(root, "app", "src", "main", "res");
      copyTree(path.join(SOURCE, "java"), javaDir);
      copyTree(path.join(SOURCE, "res"), resDir);

      const mainApp = path.join(javaDir, "MainApplication.kt");
      if (fs.existsSync(mainApp)) {
        let source = fs.readFileSync(mainApp, "utf8");
        source = insertAfter(
          source,
          "PackageList(this).packages.apply {",
          "\n          add(IncomingCallPackage())"
        );
        source = insertAfter(
          source,
          "super.onCreate()",
          "\n    IncomingCallAppState.install(this)"
        );
        source = insertAfter(
          source,
          "IncomingCallAppState.install(this)",
          "\n    CallWindow.install(this)"
        );
        fs.writeFileSync(mainApp, source);
      }
      const gradle = path.join(root, "app", "build.gradle");
      if (fs.existsSync(gradle)) {
        const source = fs.readFileSync(gradle, "utf8");
        if (!source.includes("com.google.firebase:firebase-messaging")) {
          const next = source.replace(
            "dependencies {",
            `dependencies {
    def firebaseAppPackage = new File(rootDir, "../node_modules/@react-native-firebase/app/package.json")
    if (!firebaseAppPackage.exists()) {
        firebaseAppPackage = new File(rootDir, "../../../node_modules/@react-native-firebase/app/package.json")
    }
    def firebaseBom = new groovy.json.JsonSlurper().parse(firebaseAppPackage).sdkVersions.android.firebase
    implementation platform("com.google.firebase:firebase-bom:\${firebaseBom}")
    implementation "com.google.firebase:firebase-messaging"
`
          );
          if (next !== source) fs.writeFileSync(gradle, next);
        }
      }
      return cfg;
    },
  ]);

  config = withAppBuildGradle(config, (cfg) => {
    const contents = cfg.modResults.contents;
    if (!contents.includes("com.google.firebase:firebase-messaging")) {
      cfg.modResults.contents = contents.replace(
        "dependencies {",
        `dependencies {
    def firebaseAppPackage = new File(rootDir, "../node_modules/@react-native-firebase/app/package.json")
    if (!firebaseAppPackage.exists()) {
        firebaseAppPackage = new File(rootDir, "../../../node_modules/@react-native-firebase/app/package.json")
    }
    def firebaseBom = new groovy.json.JsonSlurper().parse(firebaseAppPackage).sdkVersions.android.firebase
    implementation platform("com.google.firebase:firebase-bom:\${firebaseBom}")
    implementation "com.google.firebase:firebase-messaging"
`
      );
    }
    return cfg;
  });

  config = withAndroidManifest(config, (cfg) => {
    const application = AndroidConfig.Manifest.getMainApplicationOrThrow(cfg.modResults);
    const services = (application.service = application.service || []);
    if (
      !services.some(
        (item) =>
          item.$?.["android:name"] ===
            "io.invertase.firebase.messaging.ReactNativeFirebaseMessagingService" &&
          item.$?.["tools:node"] === "remove"
      )
    ) {
      services.push({
        $: {
          "android:name": "io.invertase.firebase.messaging.ReactNativeFirebaseMessagingService",
          "tools:node": "remove",
        },
      });
    }
    ensureService(application, ".IncomingCallMessagingService", {
      $: { "android:name": ".IncomingCallMessagingService", "android:exported": "false" },
      "intent-filter": [{ action: [{ $: { "android:name": "com.google.firebase.MESSAGING_EVENT" } }] }],
    });

    // Notifee ships its foreground service as "shortService", which Android 14+
    // stops after about three minutes. A call needs types without a time limit.
    AndroidConfig.Manifest.ensureToolsAvailable(cfg.modResults);
    ensureService(application, "app.notifee.core.ForegroundService", {
      $: {
        "android:name": "app.notifee.core.ForegroundService",
        "android:exported": "false",
        "android:foregroundServiceType": "phoneCall|microphone",
        "tools:replace": "android:foregroundServiceType",
      },
    });

    const mainActivity = AndroidConfig.Manifest.getMainActivityOrThrow(cfg.modResults);
    mainActivity.$["android:supportsPictureInPicture"] = "true";
    // Entering picture-in-picture must resize the activity, never restart it.
    const changes = new Set(
      String(mainActivity.$["android:configChanges"] || "").split("|").filter(Boolean)
    );
    ["screenSize", "smallestScreenSize", "screenLayout", "orientation"].forEach((c) => changes.add(c));
    mainActivity.$["android:configChanges"] = [...changes].join("|");

    const activities = (application.activity = application.activity || []);
    if (!activities.some((item) => item.$?.["android:name"] === ".IncomingCallActivity")) {
      activities.push({
        $: {
          "android:name": ".IncomingCallActivity",
          "android:excludeFromRecents": "true",
          "android:exported": "false",
          "android:launchMode": "singleTask",
          // Its own task: sharing the app's would hide the app from recents
          // during a call, and reveal the app behind a declined one.
          "android:taskAffinity": "com.simple_talk.app.incomingcall",
          "android:screenOrientation": "portrait",
          "android:showWhenLocked": "true",
          "android:turnScreenOn": "true",
          "android:theme": "@style/AppTheme",
        },
      });
    }

    const receivers = (application.receiver = application.receiver || []);
    if (!receivers.some((item) => item.$?.["android:name"] === ".IncomingCallReceiver")) {
      receivers.push({
        $: { "android:name": ".IncomingCallReceiver", "android:exported": "false" },
      });
    }
    return cfg;
  });

  return config;
};

module.exports = withIncomingCallScreen;

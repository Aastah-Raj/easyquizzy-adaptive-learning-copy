# ScreenGuard native plugin

Custom in-app Capacitor plugin that blocks screen capture during exams.

After you run `npx cap add android` and/or `npx cap add ios`, copy the files
in this folder into the generated native projects:

## Android
Copy `android/ScreenGuardPlugin.java` into:
```
android/app/src/main/java/app/lovable/screenguard/ScreenGuardPlugin.java
```
Register the plugin in `android/app/src/main/java/.../MainActivity.java`:
```java
import app.lovable.screenguard.ScreenGuardPlugin;
// ...
@Override
public void onCreate(Bundle savedInstanceState) {
  registerPlugin(ScreenGuardPlugin.class);
  super.onCreate(savedInstanceState);
}
```

## iOS
Copy both files into `ios/App/App/`:
- `ios/ScreenGuardPlugin.swift`
- `ios/ScreenGuardPlugin.m`

Open `ios/App/App.xcworkspace` once so Xcode picks them up.

Then run `npx cap sync` and rebuild.

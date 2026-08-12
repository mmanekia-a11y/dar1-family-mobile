import UIKit
import React
import React_RCTAppDelegate
import ReactAppDependencyProvider
import AppIntents
import GoogleMaps   // react-native-maps Google provider
import FirebaseCore

// MARK: - Replace with your real key from console.cloud.google.com
private let kGoogleMapsAPIKey = "AIzaSyDRP4U9IaLR0qFIx87StUHk6NhIN8-EX1Y"

@main
class AppDelegate: UIResponder, UIApplicationDelegate {
  var window: UIWindow?

  var reactNativeDelegate: ReactNativeDelegate?
  var reactNativeFactory: RCTReactNativeFactory?

  func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    // Firebase must be configured before any other Firebase service is used
    FirebaseApp.configure()

    // Register Google Maps API key — must be called before React Native starts
    GMSServices.provideAPIKey(kGoogleMapsAPIKey)

    // Activate Apple Watch connectivity
    PhoneSessionManager.shared.activate()

    if #available(iOS 16.0, *) {
      MantleShortcuts.updateAppShortcutParameters()
    }

    let delegate = ReactNativeDelegate()
    let factory = RCTReactNativeFactory(delegate: delegate)
    delegate.dependencyProvider = RCTAppDependencyProvider()

    reactNativeDelegate = delegate
    reactNativeFactory = factory

    window = UIWindow(frame: UIScreen.main.bounds)

    factory.startReactNative(
      withModuleName: "Dar1Family",
      in: window,
      launchOptions: launchOptions
    )

    return true
  }
}

class ReactNativeDelegate: RCTDefaultReactNativeFactoryDelegate {
  override func sourceURL(for bridge: RCTBridge) -> URL? {
    self.bundleURL()
  }

  override func bundleURL() -> URL? {
#if DEBUG
    RCTBundleURLProvider.sharedSettings().jsBundleURL(forBundleRoot: "index")
#else
    Bundle.main.url(forResource: "main", withExtension: "jsbundle")
#endif
  }
}

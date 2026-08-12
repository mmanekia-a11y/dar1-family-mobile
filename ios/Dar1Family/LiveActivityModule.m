#import <React/RCTBridgeModule.h>
#import <ReactCommon/RCTTurboModule.h>

@interface RCT_EXTERN_MODULE(LiveActivityModule, NSObject) <RCTTurboModule>
RCT_EXTERN_METHOD(startActivity:(double)deadlineMs urgency:(NSString *)urgency safeScore:(double)safeScore checkInEnabled:(BOOL)checkInEnabled)
RCT_EXTERN_METHOD(updateActivity:(double)deadlineMs urgency:(NSString *)urgency safeScore:(double)safeScore checkInEnabled:(BOOL)checkInEnabled)
RCT_EXTERN_METHOD(endActivity)
@end
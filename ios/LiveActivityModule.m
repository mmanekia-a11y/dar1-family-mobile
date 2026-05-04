#import <React/RCTBridgeModule.h>

@interface RCT_EXTERN_MODULE(LiveActivityModule, NSObject)

RCT_EXTERN_METHOD(startActivity:(double)deadlineMs urgency:(NSString *)urgency safeScore:(double)safeScore checkInEnabled:(BOOL)checkInEnabled)

RCT_EXTERN_METHOD(updateActivity:(double)deadlineMs urgency:(NSString *)urgency safeScore:(double)safeScore checkInEnabled:(BOOL)checkInEnabled)

RCT_EXTERN_METHOD(endActivity)

@end

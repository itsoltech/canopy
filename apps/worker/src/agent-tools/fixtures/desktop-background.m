#import <AppKit/AppKit.h>
#include <stdio.h>

@interface BackgroundProbe : NSObject
@end

@implementation BackgroundProbe
- (void)confirm:(id)sender {
    puts("confirmed");
    fflush(stdout);
}
@end

int main(void) {
    @autoreleasepool {
        NSApplication *app = NSApplication.sharedApplication;
        [app setActivationPolicy:NSApplicationActivationPolicyRegular];
        NSWindow *window = [[NSWindow alloc] initWithContentRect:NSMakeRect(0, 0, 440, 140)
            styleMask:NSWindowStyleMaskTitled backing:NSBackingStoreBuffered defer:NO];
        window.title = @"Lock your Mac for the Canopy test. Return in 30 seconds.";
        __attribute__((objc_precise_lifetime)) BackgroundProbe *target = [BackgroundProbe new];
        NSButton *button = [NSButton buttonWithTitle:@"Confirm sample" target:target action:@selector(confirm:)];
        button.frame = NSMakeRect(120, 45, 200, 46);
        [window.contentView addSubview:button];
        [window center];
        [NSNotificationCenter.defaultCenter addObserverForName:NSApplicationDidFinishLaunchingNotification
            object:app queue:nil usingBlock:^(NSNotification *note) {
                [window makeKeyAndOrderFront:nil];
                printf("w-%ld\n", (long)window.windowNumber);
                fflush(stdout);
            }];
        [app run];
        button.target = nil;
        (void)target;
    }
}

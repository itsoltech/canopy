#import <AppKit/AppKit.h>
#import <CoreGraphics/CoreGraphics.h>
#include <libproc.h>
#include <stdio.h>
#include <stdlib.h>
#include <unistd.h>

static CGRect bounds(NSDictionary *entry) {
    CGRect rect = CGRectNull;
    CGRectMakeWithDictionaryRepresentation((__bridge CFDictionaryRef)entry[(__bridge NSString *)kCGWindowBounds], &rect);
    return rect;
}

static void fail(const char *reason) {
    fprintf(stderr, "%s\n", reason);
    exit(1);
}

int main(void) {
    @autoreleasepool {
        struct proc_bsdinfo identity;
        if (proc_pidinfo(getpid(), PROC_PIDTBSDINFO, 0, &identity, sizeof(identity)) != sizeof(identity))
            fail("Missing process start time for target window");

        NSApplication *app = NSApplication.sharedApplication;
        [app setActivationPolicy:NSApplicationActivationPolicyRegular];
        NSWindow *window = [[NSWindow alloc] initWithContentRect:NSMakeRect(0, 0, 480, 320)
                                                      styleMask:NSWindowStyleMaskTitled
                                                        backing:NSBackingStoreBuffered defer:NO];
        window.backgroundColor = NSColor.whiteColor;
        [window center];
        [NSNotificationCenter.defaultCenter addObserverForName:NSApplicationDidFinishLaunchingNotification object:app
            queue:nil usingBlock:^(NSNotification *note) {
                [window makeKeyAndOrderFront:nil];
                [app activateIgnoringOtherApps:YES];
            }];

        __block BOOL ready = NO;
        [NSNotificationCenter.defaultCenter addObserverForName:NSWindowDidResignKeyNotification object:window
            queue:nil usingBlock:^(NSNotification *note) {
                if (ready) fail("The pointer took keyboard focus from the target window");
            }];
        const CFTimeInterval start = NSProcessInfo.processInfo.systemUptime;
        __block CFTimeInterval visibleSince = 0;
        [NSTimer scheduledTimerWithTimeInterval:0.03 repeats:YES block:^(NSTimer *timer) {
            CFTimeInterval now = NSProcessInfo.processInfo.systemUptime;
            if (now - start > 20) fail(ready ? "No visible pointer above the expected target point"
                                             : "Could not bring the fixture window to the front");
            BOOL focused = window.isKeyWindow && app.isActive &&
                NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier == getpid();
            if (ready && !focused) fail("The target application lost focus while showing the pointer");
            if (!focused) return;

            // Onscreen Quartz metadata is available without Screen Recording or Accessibility access.
            NSArray<NSDictionary *> *stack = CFBridgingRelease(
                CGWindowListCopyWindowInfo(kCGWindowListOptionOnScreenOnly, kCGNullWindowID));
            if (!stack) fail("WindowServer did not return an onscreen window inventory");
            NSUInteger index = [stack indexOfObjectPassingTest:^BOOL(NSDictionary *entry, NSUInteger i, BOOL *stop) {
                return [entry[(__bridge NSString *)kCGWindowNumber] integerValue] == window.windowNumber;
            }];
            if (index == NSNotFound) return;
            CGRect target = bounds(stack[index]);
            if (!ready) {
                printf("{\"windowId\":\"w-%ld\",\"processInstance\":\"macos-proc-v1:%llu:%llu\","
                       "\"width\":%.0f,\"height\":%.0f}\n", (long)window.windowNumber, identity.pbi_start_tvsec,
                       identity.pbi_start_tvusec, target.size.width, target.size.height);
                fflush(stdout);
                ready = YES;
                return;
            }

            // The first window covering this point must be the test's renderer, stacked above the target.
            CGPoint point = CGPointMake(target.origin.x + 120, target.origin.y + 208);
            for (NSUInteger i = 0; i < index; i++) {
                NSDictionary *entry = stack[i];
                CGRect rect = bounds(entry);
                double alpha = [entry[(__bridge NSString *)kCGWindowAlpha] doubleValue];
                if (alpha <= 0 || !CGRectContainsPoint(rect, point)) continue;
                pid_t owner = [entry[(__bridge NSString *)kCGWindowOwnerPID] intValue];
                struct proc_bsdinfo renderer;
                if (proc_pidinfo(owner, PROC_PIDTBSDINFO, 0, &renderer, sizeof(renderer)) != sizeof(renderer) ||
                    renderer.pbi_ppid != getppid() || owner == getpid() || alpha < 0.9 || !CGRectContainsRect(target, rect) ||
                    rect.size.width <= 1 || rect.size.height <= 1 || rect.size.width > 128 || rect.size.height > 128)
                    break;
                if (!visibleSince) visibleSince = now;
                if (now - visibleSince >= 0.25) exit(0);
                return;
            }
            visibleSince = 0;
        }];
        [app run];
        return 1;
    }
}

import { useEffect, useRef, useState } from "react";
import * as Clipboard from "expo-clipboard";
import { View } from "react-native";
import { Pressable } from "react-native-gesture-handler";
import { AnchoredOverlay } from "../../ui/AnchoredOverlay";
import { AnchoredMorphSurface } from "../../ui/AnchoredMorphSurface";
import { Icon } from "../../ui/Icon";
import { PickerRow, type PickerOption } from "../../ui/Picker";
import { useColors } from "../../ui/theme";
import { useAnchoredMenu } from "../../ui/useAnchoredMenu";
import type { useAttachmentDraft } from "./useAttachmentDraft";

export { AttachmentChips } from "./AttachmentChips";

type Draft = ReturnType<typeof useAttachmentDraft>;

type Source = "photos" | "files" | "paste" | "references";

function sources(imagesOnly: boolean, references: boolean, image: boolean) {
  const options: PickerOption<Source>[] = [
    { value: "photos", label: imagesOnly ? "Photos" : "Photos and videos", icon: "photo" },
    {
      value: "files",
      label: "Files",
      description: imagesOnly ? undefined : "Audio and documents",
      icon: "document-text",
    },
  ];

  if (references)
    options.push({
      value: "references",
      label: "Mention",
      description: "Issues, pull requests and threads",
      icon: "link",
    });

  if (image) options.push({ value: "paste", label: "Paste image", icon: "clipboard-document" });

  return options;
}

/** A same-window menu leaves the focused text input and its keyboard in place. */
export function AttachButton({
  draft,
  disabled,
  onFindReference,
  hitSlop,
}: {
  draft: Draft;
  disabled?: boolean;
  hitSlop?: number;
  onFindReference?: (() => void) | undefined;
}) {
  const c = useColors();
  const [busy, setBusy] = useState(false);
  const picking = useRef(false);
  const menu = useAttachmentMenu(Boolean(disabled));

  async function select(source: Source) {
    if (disabled || picking.current || !menu.close()) return;
    menu.setReturnFocus(false);
    picking.current = true;
    setBusy(true);

    try {
      if (source === "references") return onFindReference?.();
      await (source === "photos" ? draft.pickPhotos() : source === "files" ? draft.pickFiles() : draft.pasteImage());
    } finally {
      picking.current = false;
      setBusy(false);
    }
  }

  return (
    <AnchoredOverlay
      visible={menu.present}
      onClose={menu.close}
      label="Attach"
      triggerRef={menu.returnFocus ? menu.trigger : undefined}
      anchorHitSlop={hitSlop}
      renderSurface={(props) => (
        <AnchoredMorphSurface
          {...props}
          open={menu.open}
          progress={menu.progress}
          didPosition={menu.didPosition}
          width={220}
          triggerRadius={18}
          radius={20}
          coverAnchor
        />
      )}
      anchor={
        <Pressable
          ref={menu.trigger}
          accessibilityRole="button"
          accessibilityLabel={
            onFindReference ? "Attach files or add a reference" : draft.imagesOnly ? "Attach images" : "Attach files"
          }
          disabled={disabled || busy}
          accessibilityState={{ disabled: disabled || busy, expanded: menu.open, busy }}
          hitSlop={hitSlop}
          onPress={menu.show}
          style={({ pressed }) => ({
            width: 36,
            height: 36,
            borderRadius: 18,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: pressed ? c.inset : "transparent",
            opacity: disabled ? 0.4 : 1,
          })}
        >
          <Icon name={onFindReference ? "plus" : "paper-clip"} />
        </Pressable>
      }
    >
      {menu.image !== undefined && (
        <View style={{ padding: 6 }}>
          {sources(Boolean(draft.imagesOnly), Boolean(onFindReference), menu.image).map((option, index) => (
            <PickerRow
              key={option.value}
              option={{ ...option, wrapLabel: true }}
              selected={false}
              checkable={false}
              buttonRef={index === 0 ? menu.firstRow : undefined}
              onPress={() => void select(option.value)}
            />
          ))}
        </View>
      )}
    </AnchoredOverlay>
  );
}

function useAttachmentMenu(disabled: boolean) {
  const menu = useAnchoredMenu(disabled);
  const { open } = menu;
  const [image, setImage] = useState<boolean>();

  useEffect(() => {
    if (!open) return;
    let current = true;
    void Clipboard.hasImageAsync()
      .catch(() => false)
      .then((hasImage) => {
        if (current) setImage(hasImage);
      });

    return () => {
      current = false;
    };
  }, [open]);

  return {
    ...menu,
    image,
    show() {
      if (menu.show()) setImage(undefined);
    },
  };
}

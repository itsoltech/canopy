import { useLayoutEffect, useRef, useState } from "react";
import { Image, StyleSheet, Text, View } from "react-native";
import { getDocumentAsync } from "expo-document-picker";
import { File, Paths } from "expo-file-system";
import { launchImageLibraryAsync, UIImagePickerPreferredAssetRepresentationMode } from "expo-image-picker";
import {
  mascotReferenceImageError,
  mascotReferenceImageTypes,
  maxMascotReferenceImageBytes,
} from "@canopy/domain/bot-mascot";
import { Button, IconButton, Notice } from "../../ui/components";
import { PickerSheet } from "../../ui/Picker";
import { usePickerAnchor } from "../../ui/PickerPopover";
import { useColors, useTypography } from "../../ui/theme";

type Source = "photos" | "files";

export interface MascotReference {
  name: string;
  uri: string;
  data: Uint8Array;
}

async function pickReference(source: Source) {
  if (source === "files") {
    const result = await getDocumentAsync({ copyToCacheDirectory: true, type: mascotReferenceImageTypes });

    return result.assets?.[0];
  }

  const result = await launchImageLibraryAsync({
    mediaTypes: ["images"],
    quality: 1,
    preferredAssetRepresentationMode: UIImagePickerPreferredAssetRepresentationMode.Compatible,
  });

  const image = result.assets?.[0];

  return image && { name: image.fileName || "Reference image", uri: image.uri };
}

function discardCopy(uri: string) {
  try {
    const file = new File(uri);

    if (file.uri.startsWith(Paths.cache.uri)) file.delete();
  } catch {
    // The OS may already have evicted the picker copy.
  }
}

function useReferencePicker(
  onChange: (value: MascotReference | undefined) => void,
  onReading: (reading: boolean) => void,
) {
  const [error, setError] = useState("");
  const mounted = useRef(true);
  useLayoutEffect(() => {
    mounted.current = true;

    return () => {
      mounted.current = false;
    };
  }, []);

  async function choose(source: Source) {
    onReading(true);
    setError("");
    let copy: string | undefined;

    try {
      const picked = await pickReference(source);

      if (!picked) return;
      copy = picked.uri;

      if (!mounted.current) return;
      const file = new File(copy);

      if (file.size > maxMascotReferenceImageBytes) {
        setError("Choose an image up to 5 MiB.");

        return;
      }

      const data = await file.bytes();

      if (!mounted.current) return;
      const issue = mascotReferenceImageError(data);

      if (issue) setError(issue);
      else {
        onChange({ name: picked.name, uri: copy, data });
        copy = undefined;
      }
    } catch {
      if (mounted.current) setError("Couldn’t read the reference image. Choose a different image.");
    } finally {
      if (copy) discardCopy(copy);

      if (mounted.current) onReading(false);
    }
  }

  return {
    choose,
    error,
    remove: () => {
      setError("");
      onChange(undefined);
    },
  };
}

export function MascotReferencePicker({
  disabled,
  reading,
  onReading,
  value,
  onChange,
}: {
  disabled: boolean;
  reading: boolean;
  onReading: (reading: boolean) => void;
  value: MascotReference | undefined;
  onChange: (value: MascotReference | undefined) => void;
}) {
  const c = useColors();
  const type = useTypography();
  const anchor = usePickerAnchor();
  const [open, setOpen] = useState<boolean>();
  const pending = useRef<Source | undefined>(undefined);
  const { choose, error, remove } = useReferencePicker(onChange, onReading);
  const uri = value?.uri;
  useLayoutEffect(
    () => () => {
      if (uri) discardCopy(uri);
    },
    [uri],
  );

  return (
    <View style={s.section}>
      <Button
        ref={anchor}
        title={value ? "Replace image" : "Add reference image"}
        icon="photo"
        variant="ghost"
        size="sm"
        multiline
        reserveTouchTarget
        style={s.trigger}
        onPress={() => setOpen(true)}
        disabled={disabled}
        busy={reading}
      />
      {open !== undefined && (
        <PickerSheet<Source>
          anchor={anchor}
          title="Reference image"
          note="Choose a PNG, JPEG, or WebP image up to 5 MiB."
          visible={open}
          onClose={() => setOpen(false)}
          sections={[
            {
              options: [
                { value: "photos", label: "Choose from photos", icon: "photo" },
                { value: "files", label: "Choose from files", icon: "document-text" },
              ],
            },
          ]}
          onSelect={(source) => {
            pending.current = source;
          }}
          onDismiss={() => {
            const source = pending.current;
            pending.current = undefined;
            setOpen(undefined);

            if (source && !reading && !disabled) void choose(source);
          }}
        />
      )}
      {value && (
        <View style={s.row}>
          <Image
            source={{ uri: value.uri }}
            style={[s.image, { backgroundColor: c.inset }]}
            resizeMode="contain"
            accessible={false}
          />
          <Text style={[s.name, type.small, { color: c.muted }]} numberOfLines={1} ellipsizeMode="middle">
            {value.name}
          </Text>
          <IconButton label="Remove reference image" icon="x-mark" disabled={disabled || reading} onPress={remove} />
        </View>
      )}
      {error ? <Notice error>{error}</Notice> : null}
    </View>
  );
}

const s = StyleSheet.create({
  section: { gap: 4 },
  trigger: { alignSelf: "flex-start", maxWidth: "100%" },
  row: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 48 },
  image: { width: 40, height: 40, borderRadius: 6 },
  name: { flex: 1, minWidth: 0 },
});

import { IconButton, Text, useColors } from "@quieter/ui-native";
import { requireOptionalNativeModule } from "expo";
import { File } from "expo-file-system";
import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Image,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";

type RenderedPage = { count: number; uri: string; thumbnail?: string };
export const pdfRenderer = requireOptionalNativeModule<{
  render: (uri: string, index: number) => Promise<RenderedPage>;
}>("QuieterPdf");

export const PdfPreview = ({
  uri,
  onThumbnail,
}: {
  uri: string;
  onThumbnail: (thumbnail: string) => void;
}) => {
  const colors = useColors();
  const [zoom, setZoom] = useState(false);
  const [frame, setFrame] = useState({ height: 0, width: 0 });
  const [index, setIndex] = useState(0);
  const [page, setPage] = useState<
    (RenderedPage & { index: number }) | "failed"
  >();
  useEffect(() => {
    let pending = true;
    let file: File | undefined;
    const render = async () => {
      try {
        if (!pdfRenderer) {
          return;
        }
        const result = await pdfRenderer.render(uri, index);
        file = new File(result.uri);
        if (!pending) {
          if (file.exists) {
            file.delete();
          }
          return;
        }
        if (result.thumbnail) {
          onThumbnail(result.thumbnail);
        }
        setPage({ ...result, index });
      } catch {
        if (pending) {
          setPage("failed");
        }
      }
    };
    void render();
    return () => {
      pending = false;
      if (file?.exists === true) {
        file.delete();
      }
    };
  }, [index, onThumbnail, uri]);

  if (page === "failed") {
    return (
      <Text accessibilityRole="alert" style={{ color: colors.muted }}>
        Couldn’t preview this PDF. Save it to open it in another app.
      </Text>
    );
  }
  if (!page) {
    return <ActivityIndicator style={styles.page} color={colors.muted} />;
  }
  const loading = page.index !== index;
  const label = `Page ${page.index + 1} of ${page.count}`;
  return (
    <>
      <View
        style={styles.page}
        onLayout={({ nativeEvent }) => {
          const { height, width } = nativeEvent.layout;
          setFrame({ height, width });
        }}
      >
        {loading ? (
          <ActivityIndicator style={styles.page} color={colors.muted} />
        ) : (
          <ScrollView
            key={page.index}
            horizontal
            nestedScrollEnabled
            scrollEnabled={zoom}
            contentContainerStyle={styles.center}
          >
            <ScrollView
              nestedScrollEnabled
              scrollEnabled={zoom}
              contentContainerStyle={styles.center}
            >
              <Image
                accessibilityLabel={label}
                resizeMode="contain"
                source={{ uri: page.uri }}
                style={
                  zoom
                    ? { height: frame.height * 2.5, width: frame.width * 2.5 }
                    : frame
                }
                onError={() => {
                  setPage("failed");
                }}
              />
            </ScrollView>
          </ScrollView>
        )}
      </View>
      <View style={styles.pager}>
        <IconButton
          label={zoom ? "Fit page" : "Zoom in"}
          name={zoom ? "Minimize2" : "Maximize2"}
          disabled={loading}
          onPress={() => {
            setZoom(!zoom);
          }}
        />
        {page.count > 1 && (
          <IconButton
            label="Previous page"
            name="ChevronLeft"
            disabled={loading || index === 0}
            onPress={() => {
              setIndex(index - 1);
            }}
          />
        )}
        <Text accessibilityLiveRegion="polite" style={{ color: colors.text }}>
          {label}
        </Text>
        {page.count > 1 && (
          <IconButton
            label="Next page"
            name="ChevronRight"
            disabled={loading || index + 1 === page.count}
            onPress={() => {
              setIndex(index + 1);
            }}
          />
        )}
      </View>
    </>
  );
};

const styles = StyleSheet.create({
  center: { flexGrow: 1, justifyContent: "center" },
  page: { flex: 1 },
  pager: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
    minHeight: 56,
  },
});

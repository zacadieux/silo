# Readable crash reports.
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile

# Compose, Media3, OkHttp, Coil and kotlinx.serialization bring their own rules. Silo's own data classes are read from JSON
# through generated serializers, which those rules keep; this keeps their names too, for clear error messages.
-keepnames class com.cadicarp.silo.tv.data.** { *; }

# Optional parts of OkHttp that Android doesn't have.
-dontwarn org.bouncycastle.**
-dontwarn org.conscrypt.**
-dontwarn org.openjsse.**

package com.quieter.mobile.pdf;

import android.os.Bundle;
import android.os.ParcelFileDescriptor;

interface IPdfPage {
  Bundle render(in ParcelFileDescriptor source, int index, in ParcelFileDescriptor destination);
}

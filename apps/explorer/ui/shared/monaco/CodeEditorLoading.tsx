import { Box, chakra } from '@chakra-ui/react';
import React from 'react';

import useThemeColors from './utils/useThemeColors';

interface Props {
  className?: string;
  source: string;
}

const CodeEditorLoading = ({ className, source }: Props) => {
  const themeColors = useThemeColors();

  return (
    <Box
      as="pre"
      className={ className }
      bgColor={ themeColors['editor.background'] }
      color="text.primary"
      w="100%"
      h="100%"
      minW={ 0 }
      overflow="auto"
      whiteSpace="pre"
      fontFamily="mono"
      fontSize="14px"
      p={ 3 }
      m={ 0 }
      tabIndex={ 0 }
    >
      { source }
    </Box>
  );
};

export default React.memo(chakra(CodeEditorLoading));

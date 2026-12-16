import React from 'react';

import { Heading } from 'toolkit/chakra/heading';

interface Props {
  title: string;
}

const AppErrorTitle = ({ title }: Props) => {
  return <Heading mt={ 3 } fontSize="18px" lineHeight="24px" as="h1">{ title }</Heading>;
};

export default AppErrorTitle;
